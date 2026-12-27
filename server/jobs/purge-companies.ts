import type { PrismaClient } from "@/generated/prisma/client";
import type { IsoDate } from "@/lib/dates";
import { RecallError } from "@/server/integrations/recall/types";
import { companyPrefix } from "@/server/storage/keys";
import { deleteCompanyOperations } from "./delete-company";

// Scheduled job: deletes the closed companies whose deletion date has come, with all their data,
// their people's accounts (and sessions) and the activity log. Runs once a day (pnpm jobs:purge).
// Before the database, it deals with what is in Recall.ai: disconnects the calendars (the person's
// token stays there while the calendar exists), removes the assistants still on their way to or in
// a meeting and deletes the recordings still there. The files in the bucket (the logo) go through
// `removeFiles`. If Recall.ai fails, the company stays for the next day: nothing is deleted
// halfway. After 3 days still undeleted, a notice is emailed to the developer.

export type PurgedCompany = { id: string; name: string };

/** What the job asks of Recall.ai besides the recordings (nothing by default). */
export type PurgeRecall = {
  deleteCalendar: (recallCalendarId: string) => Promise<void>;
  /** Cancels an assistant that has not joined the meeting yet. */
  deleteBot: (recallBotId: string) => Promise<void>;
  /** Takes out of the meeting an assistant that has already joined. */
  leaveCall: (recallBotId: string) => Promise<void>;
  /** The assistant's last status in Recall.ai (status_changes), or null. */
  lastStatus: (recallBotId: string) => Promise<string | null>;
};

export type PurgeOptions = {
  recall?: PurgeRecall;
  /** Notice to the developer (subject and text, without personal data). */
  alert?: (subject: string, text: string) => Promise<void>;
};

/** Recall.ai keeps the recording for 7 days (http.ts, retention); with 1 day of margin. */
const MEDIA_KEPT_DAYS = 8;
/** Days after the deletion date until the notice goes out. */
const ALERT_AFTER_DAYS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

const noRecall: PurgeRecall = {
  deleteCalendar: async () => {},
  deleteBot: async () => {},
  leaveCall: async () => {},
  lastStatus: async () => null,
};

/**
 * Statuses in which the assistant has already left the meeting (the same ones
 * server/meetings/lifecycle.ts treats as the end). If the app did not find out (a lost webhook),
 * removing it gives an error: counts as done.
 */
const FINISHED = new Set(["call_ended", "fatal", "done"]);

/** A request to Recall.ai about something no longer there (404) counts as done. */
async function unlessGone(request: () => Promise<void>) {
  try {
    await request();
  } catch (error) {
    if (error instanceof RecallError && error.status === 404) return;
    throw error;
  }
}

export async function purgeDueCompanies(
  db: PrismaClient,
  today: IsoDate,
  removeFiles: (prefix: string) => Promise<void> = async () => {},
  deleteRecording: (recallBotId: string) => Promise<void> = async () => {},
  options: PurgeOptions = {},
): Promise<PurgedCompany[]> {
  const recall = options.recall ?? noRecall;
  const midnight = new Date(`${today}T00:00:00Z`);
  const due = await db.company.findMany({
    where: { status: "CLOSING", deletionScheduledAt: { lte: midnight } },
    select: { id: true, name: true, deletionScheduledAt: true },
  });

  const purged: PurgedCompany[] = [];
  for (const company of due) {
    try {
      await clearRecall(db, company.id, midnight, recall, deleteRecording);
    } catch (error) {
      console.error(`Recall.ai: ${company.name} stays for tomorrow.`, error);
      const late = (midnight.getTime() - company.deletionScheduledAt!.getTime()) / DAY_MS;
      if (late >= ALERT_AFTER_DAYS) await warn(options, company.name, late);
      continue;
    }
    await db.$transaction([
      ...(await deleteCompanyOperations(db, company.id)),
      // Only a platform record stays, without people's data.
      db.auditLog.create({
        data: {
          companyId: null,
          entityType: "Company",
          entityId: company.id,
          action: "company.purged",
          before: { name: company.name },
        },
      }),
    ]);
    // The files (logos) last: if they fail, the database no longer has the company.
    await removeFiles(companyPrefix(company.id));
    purged.push(company);
  }
  return purged.map(({ id, name }) => ({ id, name }));
}

/** Everything the company still has in Recall.ai. An error (except 404) stays for tomorrow. */
async function clearRecall(
  db: PrismaClient,
  companyId: string,
  midnight: Date,
  recall: PurgeRecall,
  deleteRecording: (recallBotId: string) => Promise<void>,
) {
  // All of them, even the disconnected ones: when disconnecting, a Recall.ai error does not stop
  // them from being disconnected in the app (connect.ts).
  const calendars = await db.calendarConnection.findMany({
    where: { companyId },
    select: { recallCalendarId: true },
  });
  for (const calendar of calendars) {
    await unlessGone(() => recall.deleteCalendar(calendar.recallCalendarId));
  }

  const live = await db.meetingBot.findMany({
    where: { companyId, status: { in: ["SCHEDULED", "WAITING_ROOM", "RECORDING"] } },
    select: { recallBotId: true, status: true },
  });
  for (const bot of live) await withdraw(recall, bot);

  // Only those that recorded and ended less than 8 days ago (or started recording less than 8 days
  // ago, if the end never reached the app): for the others, Recall.ai has already deleted the
  // recording by itself.
  const since = new Date(midnight.getTime() - MEDIA_KEPT_DAYS * DAY_MS);
  const recorded = await db.meetingBot.findMany({
    where: {
      companyId,
      mediaDeletedAt: null,
      recordingStartedAt: { not: null },
      OR: [{ endedAt: { gte: since } }, { endedAt: null, recordingStartedAt: { gte: since } }],
    },
    select: { recallBotId: true },
  });
  const justLeft = new Set(live.map((bot) => bot.recallBotId));
  for (const bot of recorded) {
    if (!justLeft.has(bot.recallBotId)) {
      await unlessGone(() => deleteRecording(bot.recallBotId));
      continue;
    }
    // It has just left: Recall.ai may still be finishing the recording and refuse. Does not wait
    // for the next day (the app would process the meeting of a company being deleted); if it fails,
    // the recording goes by itself after 7 days (retention).
    await deleteRecording(bot.recallBotId).catch((error) =>
      console.error(
        `Recall.ai: the recording of ${bot.recallBotId} goes through retention.`,
        error,
      ),
    );
  }
}

/**
 * Cancels or takes out of the meeting an assistant the app believes is on its way or in a meeting.
 */
async function withdraw(recall: PurgeRecall, bot: { recallBotId: string; status: string }) {
  try {
    if (bot.status === "SCHEDULED") {
      try {
        await unlessGone(() => recall.deleteBot(bot.recallBotId));
        return;
      } catch (error) {
        // 405: it has already joined the meeting (docs.recall.ai, bot_destroy); removed like the
        // others.
        if (!(error instanceof RecallError && error.status === 405)) throw error;
      }
    }
    await unlessGone(() => recall.leaveCall(bot.recallBotId));
  } catch (error) {
    // Refused: it may have left already without the app knowing. Ask Recall.ai.
    if (!(error instanceof RecallError) || error.status >= 500 || error.status === 429) {
      throw error;
    }
    const status = await recall.lastStatus(bot.recallBotId);
    if (!status || !FINISHED.has(status)) throw error;
  }
}

async function warn(options: PurgeOptions, name: string, late: number) {
  if (!options.alert) return;
  const days = Math.floor(late);
  try {
    await options.alert(
      `the company ${name} has not been deleted`,
      `The company ${name} should have been deleted ${days} days ago, but Recall.ai gave an error.` +
        " The daily job tries again tomorrow and sends this notice until it is resolved." +
        "\n\nThe full error is in the logs of the daily job.",
    );
  } catch (error) {
    console.error(`Notice about ${name} not sent.`, error);
  }
}
