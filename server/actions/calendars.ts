"use server";

import { after } from "next/server";
import * as z from "zod";
import type { CalendarPlatform } from "@/generated/prisma/client";
import { ctxCan, type MemberCtx } from "@/server/auth/context";
import { getActionCtx } from "@/server/auth/session";
import { connectCalendar, disconnectCalendar } from "@/server/calendars/connect";
import { availableProviders, calendarsSimulated } from "@/server/calendars/providers";
import { calendarDeps } from "@/server/calendars/runner";
import { cancelMeetingBot, sendBotToEvent } from "@/server/calendars/sync";
import { audit } from "@/server/data/audit";
import { forCompany, prisma } from "@/server/data/db";
import { meetingAccess } from "@/server/meetings/access";
import { loadSettings } from "@/server/meetings/settings";

// Calendars: the admin enables each provider for the company and connects the assistant account
// (invitations); each person connects their calendar in the profile menu. With the simulated
// Recall.ai it connects right away, without OAuth; with the real one the action returns the OAuth
// URL (/api/calendar/oauth/...), which only exists with a configured OAuth client.

export type CalendarError =
  "invalidInput" | "forbidden" | "notFound" | "unavailable" | "disabled" | "started" | "failed";
export type CalendarResult = { ok: true; redirect?: string } | { ok: false; error: CalendarError };

const platformSchema = z.enum(["GOOGLE", "MICROSOFT"]);

async function memberCtx(): Promise<MemberCtx | null> {
  const ctx = await getActionCtx();
  return ctx?.kind === "member" ? ctx : null;
}

/** Connects (simulated) or returns the OAuth URL (real). */
async function connect(
  ctx: MemberCtx,
  platform: CalendarPlatform,
  kind: "personal" | "invites",
): Promise<CalendarResult> {
  if (!availableProviders(process.env, ctx.isDemo)[platform]) {
    return { ok: false, error: "unavailable" };
  }
  // In the demo, always simulated (nothing leaves the app).
  if (!ctx.isDemo && !calendarsSimulated()) {
    const path = platform === "GOOGLE" ? "google" : "microsoft";
    return { ok: true, redirect: `/api/calendar/oauth/${path}?kind=${kind}` };
  }
  const domain = ctx.email.split("@")[1] ?? "exemplo.test";
  try {
    await connectCalendar(calendarDeps({ demo: ctx.isDemo }), {
      companyId: ctx.companyId,
      memberId: kind === "personal" ? ctx.memberId : null,
      connectedById: ctx.memberId,
      platform,
      refreshToken: "simulado",
      clientId: "simulado",
      clientSecret: "simulado",
      email: kind === "personal" ? ctx.email : `assistente@${domain}`,
    });
  } catch (error) {
    console.error("Calendar: could not connect.", error);
    return { ok: false, error: "failed" };
  }
  await audit(forCompany(ctx.companyId), ctx, {
    entityType: "Calendar",
    entityId: ctx.memberId,
    action: kind === "personal" ? "calendar.connected" : "calendar.botAccount",
    after: { platform },
  });
  return { ok: true };
}

/** "My calendar · Connect": only the providers the admin enabled. */
export async function connectMyCalendarAction(platform: unknown): Promise<CalendarResult> {
  const ctx = await memberCtx();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = platformSchema.safeParse(platform);
  if (!parsed.success) return { ok: false, error: "invalidInput" };
  const settings = await loadSettings(prisma, ctx.companyId);
  const enabled =
    parsed.data === "GOOGLE" ? settings.calendars.google : settings.calendars.microsoft;
  if (!enabled) return { ok: false, error: "disabled" };
  return connect(ctx, parsed.data, "personal");
}

/** "My calendar · Disconnect". */
export async function disconnectMyCalendarAction(): Promise<CalendarResult> {
  const ctx = await memberCtx();
  if (!ctx) return { ok: false, error: "forbidden" };
  const db = forCompany(ctx.companyId);
  const connections = await db.calendarConnection.findMany({
    where: { memberId: ctx.memberId, status: { not: "DISCONNECTED" } },
  });
  for (const connection of connections) await disconnectCalendar(calendarDeps(), connection.id);
  await audit(db, ctx, {
    entityType: "Calendar",
    entityId: ctx.memberId,
    action: "calendar.disconnected",
  });
  return { ok: true };
}

/** Admin › Calendars: enable or disable a provider for the company (admin only). */
export async function setProviderEnabledAction(
  platform: unknown,
  enabled: unknown,
): Promise<CalendarResult> {
  const ctx = await memberCtx();
  if (!ctx || !ctxCan(ctx, "management.access")) return { ok: false, error: "forbidden" };
  const parsed = z
    .object({ platform: platformSchema, enabled: z.boolean() })
    .safeParse({ platform, enabled });
  if (!parsed.success) return { ok: false, error: "invalidInput" };
  if (parsed.data.enabled && !availableProviders(process.env, ctx.isDemo)[parsed.data.platform]) {
    return { ok: false, error: "unavailable" };
  }
  const field =
    parsed.data.platform === "GOOGLE" ? "googleCalendarEnabled" : "microsoftCalendarEnabled";
  const db = forCompany(ctx.companyId);
  await db.companySettings.upsert({
    where: { companyId: ctx.companyId },
    create: { companyId: ctx.companyId, [field]: parsed.data.enabled },
    update: { [field]: parsed.data.enabled },
  });
  // Disabling: everyone's calendars from that provider are no longer connected.
  if (!parsed.data.enabled) {
    const connections = await db.calendarConnection.findMany({
      where: {
        platform: parsed.data.platform,
        memberId: { not: null },
        status: { not: "DISCONNECTED" },
      },
    });
    for (const connection of connections) await disconnectCalendar(calendarDeps(), connection.id);
  }
  await audit(db, ctx, {
    entityType: "CompanySettings",
    entityId: ctx.companyId,
    action: parsed.data.enabled ? "calendar.providerOn" : "calendar.providerOff",
    after: { platform: parsed.data.platform },
  });
  return { ok: true };
}

/** Admin › Invite the assistant by email: connect or change the account (admin only). */
export async function connectBotAccountAction(platform: unknown): Promise<CalendarResult> {
  const ctx = await memberCtx();
  if (!ctx || !ctxCan(ctx, "management.access")) return { ok: false, error: "forbidden" };
  const parsed = platformSchema.safeParse(platform);
  if (!parsed.success) return { ok: false, error: "invalidInput" };
  return connect(ctx, parsed.data, "invites");
}

/** "Send assistant" on a calendar event (when it does not join by itself). */
export async function sendBotToEventAction(eventId: unknown): Promise<CalendarResult> {
  const ctx = await memberCtx();
  if (!ctx) return { ok: false, error: "forbidden" };
  const id = z.string().min(1).safeParse(eventId);
  if (!id.success) return { ok: false, error: "invalidInput" };
  const event = await forCompany(ctx.companyId).calendarEvent.findFirst({
    where: { id: id.data, isDeleted: false },
    include: { calendar: { select: { memberId: true } } },
  });
  // Only the calendar's owner (or the admin).
  if (!event || (event.calendar.memberId !== ctx.memberId && ctx.role !== "ADMIN")) {
    return { ok: false, error: "notFound" };
  }
  try {
    const result = await sendBotToEvent(calendarDeps(), event.id, ctx.userId);
    if (result === "none") return { ok: false, error: "unavailable" };
    if (result === "started") return { ok: false, error: "started" };
  } catch (error) {
    console.error(`Calendar: could not schedule the assistant for event ${event.id}.`, error);
    return { ok: false, error: "failed" };
  }
  await audit(forCompany(ctx.companyId), ctx, {
    entityType: "CalendarEvent",
    entityId: event.id,
    action: "calendar.botScheduled",
  });
  return { ok: true };
}

/** "Cancel assistant" on a meeting scheduled from the calendar. */
export async function cancelScheduledBotAction(meetingId: unknown): Promise<CalendarResult> {
  const ctx = await memberCtx();
  if (!ctx) return { ok: false, error: "forbidden" };
  const id = z.string().min(1).safeParse(meetingId);
  if (!id.success) return { ok: false, error: "invalidInput" };
  const db = forCompany(ctx.companyId);
  const access = await meetingAccess(db, ctx, id.data);
  if (!access) return { ok: false, error: "notFound" };
  // Whoever sent it (the calendar's owner), the project's PM and the admin, as in "Remove".
  const canManage =
    ctx.role === "ADMIN" ||
    access.meeting.sentById === ctx.memberId ||
    (!!access.meeting.projectId && ctx.managedProjectIds.has(access.meeting.projectId));
  if (!canManage) return { ok: false, error: "forbidden" };
  if (access.meeting.status !== "SCHEDULED" || access.meeting.source === "LINK") {
    return { ok: false, error: "started" };
  }
  try {
    await cancelMeetingBot(calendarDeps(), id.data);
  } catch (error) {
    console.error(`Calendar: could not cancel the assistant of meeting ${id.data}.`, error);
    return { ok: false, error: "failed" };
  }
  await audit(db, ctx, {
    entityType: "Meeting",
    entityId: id.data,
    action: "calendar.botCancelled",
  });
  return { ok: true };
}

/** After turning on "Join automatically": schedules the future events right away. */
export async function scheduleCompanyEvents(companyId: string) {
  const run = async () => {
    const { reconcileCompany } = await import("@/server/calendars/sync");
    await reconcileCompany(calendarDeps(), companyId).catch((error) =>
      console.error("Calendar: reviewing the events failed.", error),
    );
  };
  try {
    after(run);
  } catch {
    void run();
  }
}
