"use server";

import { randomUUID } from "node:crypto";
import * as z from "zod";
import { MESSAGES } from "@/i18n/messages";
import { ctxCan, type MemberCtx } from "@/server/auth/context";
import { getActionCtx } from "@/server/auth/session";
import { audit } from "@/server/data/audit";
import { forCompany, prisma } from "@/server/data/db";
import { loadActiveMeetings, type ActiveMeeting } from "@/server/data/meetings";
import { checkProjectChoice } from "@/server/data/projects";
import { recallClient } from "@/server/integrations/recall";
import { RecallError, type RecallClient } from "@/server/integrations/recall/types";
import { loadSettings } from "@/server/meetings/settings";
import { scheduleResume } from "@/server/meetings/summary-runner";
import { syncStaleBots } from "@/server/meetings/sync";
import { withdrawBot } from "@/server/meetings/withdraw";
import { PLATFORM_LABEL, parseMeetingUrl } from "@/server/meetings/platform";

// Calendar › Send assistant, Try again and Remove assistant. Everyone in the company can send the
// assistant; removing and trying again is for whoever sent it, the project's PM and the admin.

export type MeetingError =
  | "missingLink"
  | "invalidLink"
  | "alreadyActive"
  | "busy"
  | "sendFailed"
  | "notFound"
  | "invalidState"
  | "forbidden"
  | "invalidProject";

export type MeetingResult =
  { ok: true; id: string; platform: string } | { ok: false; error: MeetingError };

/** Error 507 (no free assistants): Recall.ai asks to retry every 30 s. */
const BUSY_RETRIES = 3;
const BUSY_WAIT_MS = Number(process.env.RECALL_BUSY_WAIT_MS ?? 30_000);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function memberCtx(): Promise<MemberCtx | null> {
  const ctx = await getActionCtx();
  return ctx?.kind === "member" && ctxCan(ctx, "bot.send") ? ctx : null;
}

async function createRecallBot(
  recall: RecallClient,
  ctx: MemberCtx,
  meeting: { id: string; meetingUrl: string },
) {
  // Name, message and waiting room from Admin › Assistant and integrations.
  const settings = await loadSettings(prisma, ctx.companyId);
  for (let attempt = 0; ; attempt++) {
    try {
      return await recall.createBot({
        meetingUrl: meeting.meetingUrl,
        botName: settings.botName,
        joinMessage: settings.joinMessage,
        waitingRoomTimeoutSeconds: settings.waitingRoomMinutes * 60,
        metadata: { meetingId: meeting.id, companyId: ctx.companyId },
      });
    } catch (error) {
      if (error instanceof RecallError && error.status === 507 && attempt < BUSY_RETRIES) {
        await sleep(BUSY_WAIT_MS);
        continue;
      }
      throw error;
    }
  }
}

/** Connects a new Recall.ai assistant to an existing meeting. */
async function attachBot(ctx: MemberCtx, meeting: { id: string; meetingUrl: string }) {
  const { botId } = await createRecallBot(recallClient({ demo: ctx.isDemo }), ctx, meeting);
  await forCompany(ctx.companyId).meetingBot.create({
    data: {
      companyId: ctx.companyId,
      meetingId: meeting.id,
      recallBotId: botId,
      sentById: ctx.memberId,
    },
  });
}

/** Is there already an assistant joining, in the waiting room or recording on this link? */
async function activeOnLink(ctx: MemberCtx, url: string) {
  return forCompany(ctx.companyId).meeting.findFirst({
    where: { meetingUrl: url, status: { in: ["SCHEDULED", "WAITING_ROOM", "RECORDING"] } },
    select: { id: true },
  });
}

const sendSchema = z.object({
  link: z.string().max(2000),
  /** Empty or missing: no project. */
  projectId: z.string().max(100).nullish(),
});

/**
 * Send the assistant to a meeting now, by link (Teams, Google Meet, Zoom). With the project
 * already chosen, the summary and auto-sharing use it.
 */
export async function sendBotAction(input: unknown): Promise<MeetingResult> {
  const ctx = await memberCtx();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = sendSchema.safeParse(input);
  if (parsed.error?.issues.some((issue) => issue.path[0] === "projectId")) {
    return { ok: false, error: "invalidProject" };
  }
  const link = parsed.success ? parsed.data.link.trim() : "";
  if (!link) return { ok: false, error: "missingLink" };
  const meetingLink = parseMeetingUrl(link);
  if (!meetingLink) return { ok: false, error: "invalidLink" };
  if (await activeOnLink(ctx, meetingLink.url)) return { ok: false, error: "alreadyActive" };

  const db = forCompany(ctx.companyId);
  // Whoever sends the assistant counts as present in the meeting.
  const projectId = parsed.data?.projectId || null;
  if ((await checkProjectChoice(db, ctx, "present", projectId)) !== "ok") {
    return { ok: false, error: "invalidProject" };
  }
  const company = await db.company.findFirstOrThrow({ select: { defaultLocale: true } });
  const locale = company.defaultLocale === "en" ? "en" : "pt";
  const platform = PLATFORM_LABEL[meetingLink.platform];
  const meeting = await db.meeting.create({
    data: {
      id: randomUUID(),
      companyId: ctx.companyId,
      projectId,
      // "Reunião Teams" until there is a better title.
      title: `${MESSAGES[locale].Agenda.meetingOf}${platform}`,
      titleIsDefault: true,
      platform: meetingLink.platform,
      meetingUrl: meetingLink.url,
      sentById: ctx.memberId,
    },
  });
  try {
    await attachBot(ctx, meeting);
  } catch (error) {
    // Without an assistant the meeting never existed for anyone: it goes.
    console.error("Recall.ai: could not create the assistant.", error);
    await db.meeting.delete({ where: { id: meeting.id } });
    const busy = error instanceof RecallError && error.status === 507;
    return { ok: false, error: busy ? "busy" : "sendFailed" };
  }
  await audit(db, ctx, {
    entityType: "Meeting",
    entityId: meeting.id,
    action: "meeting.botSent",
    after: { platform: meetingLink.platform, source: "LINK", projectId },
  });
  return { ok: true, id: meeting.id, platform };
}

const idSchema = z.object({ meetingId: z.string().min(1) });

async function manageable(ctx: MemberCtx, input: unknown) {
  const parsed = idSchema.safeParse(input);
  if (!parsed.success) return null;
  const meeting = await forCompany(ctx.companyId).meeting.findFirst({
    where: { id: parsed.data.meetingId },
    include: { bots: { orderBy: { createdAt: "desc" }, take: 1 } },
  });
  if (!meeting) return null;
  const allowed =
    ctx.role === "ADMIN" ||
    meeting.sentById === ctx.memberId ||
    (!!meeting.projectId && ctx.managedProjectIds.has(meeting.projectId));
  return { meeting, allowed };
}

/** "Try again": a new assistant for the same meeting (one that has left does not come back). */
export async function retryBotAction(input: unknown): Promise<MeetingResult> {
  const ctx = await memberCtx();
  if (!ctx) return { ok: false, error: "forbidden" };
  const found = await manageable(ctx, input);
  if (!found) return { ok: false, error: "notFound" };
  if (!found.allowed) return { ok: false, error: "forbidden" };
  const { meeting } = found;
  if (meeting.status !== "FAILED") return { ok: false, error: "invalidState" };
  if (await activeOnLink(ctx, meeting.meetingUrl)) return { ok: false, error: "alreadyActive" };
  try {
    await attachBot(ctx, meeting);
  } catch (error) {
    console.error("Recall.ai: could not create the assistant.", error);
    const busy = error instanceof RecallError && error.status === 507;
    return { ok: false, error: busy ? "busy" : "sendFailed" };
  }
  const db = forCompany(ctx.companyId);
  await db.meeting.update({
    where: { id: meeting.id },
    data: { status: "SCHEDULED", failureCode: null },
  });
  await audit(db, ctx, {
    entityType: "Meeting",
    entityId: meeting.id,
    action: "meeting.botRetried",
  });
  return { ok: true, id: meeting.id, platform: PLATFORM_LABEL[meeting.platform] };
}

/**
 * Remove the assistant (confirmed on screen). While recording: it leaves and what it recorded is
 * transcribed. In the waiting room: it leaves and the meeting is not recorded. The webhooks do the
 * rest.
 */
export async function removeBotAction(input: unknown): Promise<MeetingResult> {
  const ctx = await memberCtx();
  if (!ctx) return { ok: false, error: "forbidden" };
  const found = await manageable(ctx, input);
  if (!found) return { ok: false, error: "notFound" };
  if (!found.allowed) return { ok: false, error: "forbidden" };
  const { meeting } = found;
  const bot = meeting.bots[0];
  if (!bot || !["SCHEDULED", "WAITING_ROOM", "RECORDING"].includes(meeting.status)) {
    return { ok: false, error: "invalidState" };
  }
  await withdrawBot(bot.recallBotId);
  await audit(forCompany(ctx.companyId), ctx, {
    entityType: "Meeting",
    entityId: meeting.id,
    action: "meeting.botRemoved",
    before: { status: meeting.status },
  });
  return { ok: true, id: meeting.id, platform: PLATFORM_LABEL[meeting.platform] };
}

/** The "Active assistants" panel asks every 5 s while there is one. */
export async function activeMeetingsAction(): Promise<ActiveMeeting[] | null> {
  const ctx = await memberCtx();
  if (!ctx) return null;
  // If a webhook was lost, asks Recall.ai before answering.
  await syncStaleBots(ctx.companyId).catch((error) =>
    console.error("Recall.ai: checking the assistants failed.", error),
  );
  // And resumes the summaries still to be generated (after answering).
  scheduleResume(ctx.companyId);
  return loadActiveMeetings(forCompany(ctx.companyId), ctx);
}
