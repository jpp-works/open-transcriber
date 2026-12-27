// Scheduled job: deletes the closed companies whose deletion date has come and the expired demo
// copies (pnpm jobs:purge). In production it runs once a day and checks that the night's backup
// exists. The parts do not depend on each other.
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client";
import { purgeDueCompanies } from "../server/jobs/purge-companies";
import { todayInLisbon } from "../lib/dates";
import { sendAlert, sendDeveloperAlert } from "../server/backups/alert";
import { checkBackups, recordPurged, requireStore } from "../server/backups/check";
import { backupStore } from "../server/backups/store";
import { recallClient } from "../server/integrations/recall";
import { fileStorage } from "../server/storage";
import { removeExpiredDemoCopies } from "../server/demo/copies";

const db = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

async function purge() {
  const today = todayInLisbon();
  // The files in the bucket (the logo) and whatever is still in Recall.ai: calendars, assistants
  // and recordings.
  const recall = recallClient();
  const purged = await purgeDueCompanies(
    db,
    today,
    (prefix) => fileStorage().removePrefix(prefix),
    (botId) => recall.deleteMedia(botId),
    {
      recall: {
        deleteCalendar: (id) => recall.deleteCalendar(id),
        deleteBot: (id) => recall.deleteBot(id),
        leaveCall: (id) => recall.leaveCall(id),
        lastStatus: async (id) => (await recall.getStatusChanges(id)).at(-1)?.code ?? null,
      },
      alert: (subject, text) => sendDeveloperAlert("transcriber: daily job", subject, text),
    },
  );
  // Demo copies unused for more than 2 hours (also deleted on each visit to /demo; this catches
  // those left overnight).
  const demos = await removeExpiredDemoCopies(db, new Date());
  console.log(`${today}: ${demos} demo copy(ies) deleted.`);
  console.log(
    purged.length === 0
      ? `${today}: no company to delete.`
      : `${today}: ${purged.length} company(ies) deleted: ${purged.map((c) => c.name).join(", ")}.`,
  );
}

/** Runs every part, even if one fails; each error goes to the logs. */
async function runEach(parts: (() => Promise<void>)[]) {
  let ok = true;
  for (const part of parts) {
    try {
      await part();
    } catch (error) {
      console.error(error);
      ok = false;
    }
  }
  return ok;
}

async function backups() {
  try {
    const store = requireStore(backupStore());
    if (!store) return console.log("No backups bucket: nothing to check.");
    const ok = await runEach([
      () => checkBackups(store, new Date(), sendAlert),
      () => recordPurged(store, db),
    ]);
    if (!ok) throw new Error("The backups part failed: see the errors above.");
  } catch (error) {
    await sendAlert(
      "the daily job had a problem with the backups",
      "At least one of these parts failed: checking tonight's backup, sending an email " +
        "about the backups or updating the list of deleted companies." +
        "\n\nThe full error is in the logs of the daily job.",
    ).catch((failed) => console.error(failed));
    throw error;
  }
}

async function main() {
  if (!(await runEach([purge, backups]))) process.exitCode = 1;
  await db.$disconnect();
}

void main();
