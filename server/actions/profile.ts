"use server";

import * as z from "zod";
import { routing, type AppLocale } from "@/i18n/routing";
import { getActionCtx } from "@/server/auth/session";
import { forCompany, prisma } from "@/server/data/db";

// The person's own preferences (profile menu). They do nothing without a session.

const localeSchema = z.enum(routing.locales);

/** Language stored on the person: the app and the emails use it from now on. */
export async function setLocaleAction(locale: AppLocale): Promise<void> {
  const ctx = await getActionCtx();
  const parsed = localeSchema.safeParse(locale);
  if (!ctx || !parsed.success) return;
  await prisma.user.update({ where: { id: ctx.userId }, data: { locale: parsed.data } });
}

/** Notice emails for new notifications (the ones in the app always stay). */
export async function setNotificationEmailsAction(on: boolean): Promise<{ ok: boolean }> {
  const ctx = await getActionCtx();
  if (!ctx || ctx.kind !== "member" || typeof on !== "boolean") return { ok: false };
  await forCompany(ctx.companyId).member.update({
    where: { id: ctx.memberId },
    data: { notificationEmails: on },
  });
  return { ok: true };
}

/**
 * The guided tour was seen or skipped: it does not open by itself again (it stays under "View
 * tutorial").
 */
export async function markTutorialSeenAction(): Promise<void> {
  const ctx = await getActionCtx();
  if (!ctx || ctx.kind !== "member") return;
  await prisma.user.update({ where: { id: ctx.userId }, data: { tutorialSeenAt: new Date() } });
}

/**
 * Limit of the personal instructions: enough for a long paragraph without weighing on the prompt.
 */
const SUMMARY_INSTRUCTIONS_MAX = 2000;
const instructionsSchema = z.string().max(SUMMARY_INSTRUCTIONS_MAX);

/**
 * "My summary instructions": used only by "For me". When blank they cease to exist ("For me" then
 * searches only by name and job title).
 */
export async function setSummaryInstructionsAction(text: string): Promise<{ ok: boolean }> {
  const ctx = await getActionCtx();
  const parsed = instructionsSchema.safeParse(text);
  if (!ctx || ctx.kind !== "member" || !parsed.success) return { ok: false };
  const value = parsed.data.trim();
  await forCompany(ctx.companyId).member.update({
    where: { id: ctx.memberId },
    data: { summaryInstructions: value === "" ? null : value },
  });
  return { ok: true };
}
