import type { PrismaClient } from "@/generated/prisma/client";
import { backupFolder, daysWithBackup, hasBackupOf } from "./policy";
import type { BackupStore } from "./store";

// The daily job (03:00 UTC) checks that the 02:00 backup exists. Catches what the backup itself
// cannot report: never having started. On Mondays it says how the week went; if that email stops
// arriving, both jobs have stopped.

type Alert = (subject: string, text: string) => Promise<void>;

export async function checkBackups(store: BackupStore, now: Date, alert: Alert) {
  const keys = await store.list(backupFolder());
  const ok = hasBackupOf(keys, now);
  // Before the emails: if one of them fails, the answer is already in the logs.
  console.log(ok ? "Today's backup exists." : "Today's backup is MISSING.");
  if (!ok) {
    await alert(
      "tonight's backup is missing",
      "There is no backup made today. The previous ones are still stored.\n\n" +
        "See the logs of the backup job and run the backup again.",
    );
  }
  if (now.getUTCDay() === 1) {
    const days = daysWithBackup(keys, now);
    await alert(
      `${days} of 7 made this week`,
      `There was a backup on ${days} of the last 7 days.` +
        (days < 7 ? " In the first weeks fewer is normal." : ""),
    );
  }
}

/**
 * Outside the database, because a restore may bring back companies already deleted: only the id
 * and the date. It comes from the activity log, so what fails one day is stored the next.
 */
export async function recordPurged(store: BackupStore, db: PrismaClient) {
  const known = new Set(await purgedCompanyIds(store));
  const purged = await db.auditLog.findMany({
    where: { action: "company.purged", entityId: { notIn: [...known] } },
    select: { entityId: true, at: true },
  });
  for (const { entityId: id, at } of purged) {
    await store.putText(`purged/${id}.json`, JSON.stringify({ id, at }));
  }
}

export async function purgedCompanyIds(store: BackupStore) {
  return (await store.list("purged/")).map((k) => k.replace(/^purged\/|\.json$/g, ""));
}

/**
 * On Railway both jobs must have the bucket; on a local computer, without it there are no backups.
 */
export function requireStore(store: BackupStore | null, env: NodeJS.ProcessEnv = process.env) {
  if (!store && env.RAILWAY_ENVIRONMENT_NAME) {
    throw new Error("The BACKUP_S3_ variables are missing from this service.");
  }
  return store;
}
