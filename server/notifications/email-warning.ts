import "server-only";
import { after } from "next/server";
import type { PrismaClient } from "@/generated/prisma/client";
import { routing, type AppLocale } from "@/i18n/routing";
import { prisma } from "@/server/data/db";
import { sendEmail, type OutgoingEmail } from "@/server/email/send";
import { notificationsEmail, toLocale } from "@/server/email/templates";

// Email notices of notifications: when someone gets a new notification, a short email says how many
// are unread, without details. At most one per person every 15 minutes (within that time none goes
// out, nor is one kept for later); only to active people with emails turned on. Goes out after the
// action answers, so as not to delay it.

export const THROTTLE_MS = 15 * 60 * 1000;

export type WarningDeps = {
  db: PrismaClient;
  send: (email: OutgoingEmail) => Promise<void>;
  now: () => Date;
};

const defaults = (): WarningDeps => ({ db: prisma, send: sendEmail, now: () => new Date() });

/** Calendar URL in the person's language (without depending on Next's navigation). */
const agendaPath = (locale: AppLocale) => `/${locale}${routing.pathnames["/calendar"][locale]}`;

/** Schedules the notice for those who just got notifications (without making the caller wait). */
export function warnByEmail(recipientIds: readonly (string | null | undefined)[]) {
  const ids = [...new Set(recipientIds.filter((id): id is string => !!id))];
  if (ids.length === 0) return;
  const run = async () => {
    try {
      await sendNotificationWarnings(ids);
    } catch (error) {
      // A failed notice must not affect the action that already answered.
      console.error("[email] notification notice failed", error);
    }
  };
  try {
    after(run);
  } catch {
    // Outside a request (simulated Recall.ai, background summary): right after.
    void run();
  }
}

/** Sends the notices due; returns who received them. */
export async function sendNotificationWarnings(
  memberIds: readonly string[],
  deps: WarningDeps = defaults(),
): Promise<string[]> {
  const now = deps.now();
  const members = await deps.db.member.findMany({
    where: {
      id: { in: [...memberIds] },
      status: "ACTIVE",
      notificationEmails: true,
      // Never in the demo.
      company: { status: { in: ["SETUP", "ACTIVE"] }, isDemo: false },
    },
    include: { user: { select: { email: true, locale: true } } },
  });
  const warned: string[] = [];
  for (const member of members) {
    // Reserves the send atomically: two simultaneous requests do not send two emails.
    const reserved = await deps.db.member.updateMany({
      where: {
        id: member.id,
        OR: [
          { lastNotificationEmailAt: null },
          { lastNotificationEmailAt: { lt: new Date(now.getTime() - THROTTLE_MS) } },
        ],
      },
      data: { lastNotificationEmailAt: now },
    });
    if (reserved.count === 0) continue;
    const unread = await deps.db.notification.count({
      where: { companyId: member.companyId, recipientId: member.id, readAt: null },
    });
    if (unread === 0) continue;
    const locale = toLocale(member.user.locale);
    await deps.send(
      await notificationsEmail(member.user.email, locale, {
        count: unread,
        url: `${process.env.BETTER_AUTH_URL ?? ""}${agendaPath(locale)}`,
      }),
    );
    warned.push(member.id);
  }
  return warned;
}
