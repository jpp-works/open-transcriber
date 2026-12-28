// Database backup (pnpm backup:run), meant for a daily job. Needs pg_dump 18 and age
// (backups/Dockerfile).
import "dotenv/config";
import { readFile } from "node:fs/promises";
import { sendAlert } from "../server/backups/alert";
import { backupFolder, TEST_PREFIX } from "../server/backups/policy";
import { BackupError, runBackup } from "../server/backups/run";
import { backupStore } from "../server/backups/store";

/** The public key is not a secret. Only the owner holds the private one, away from the server. */
const publicKeyFile = () =>
  readFile("backups/public-key.txt", "utf8").catch((error) => {
    throw new BackupError("read the public key", error);
  });

/** A wrong BACKUP_FOLDER is a configuration problem: that is what the notice must say. */
function configuredFolder() {
  try {
    return backupFolder();
  } catch (error) {
    throw new BackupError("read the configuration", error);
  }
}

async function main() {
  try {
    const store = backupStore();
    // Only for a restore test: another key, another folder. If it is left behind, the daily job
    // warns that the night's backup is missing.
    const testKey = process.env.BACKUP_TEST_PUBLIC_KEY;
    const { DATABASE_URL } = process.env;
    if (!store || !DATABASE_URL) {
      throw new BackupError("read the configuration", new Error("A variable is missing."));
    }
    const result = await runBackup({
      databaseUrl: DATABASE_URL,
      store,
      publicKey: testKey || (await publicKeyFile()),
      now: new Date(),
      prefix: testKey ? TEST_PREFIX : configuredFolder(),
    });
    const tables = Object.keys(result.manifest.tables).length;
    console.log(
      `Backup done: ${result.key} (${result.manifest.bytes} bytes, ${tables} tables). ` +
        `${result.removed} old file(s) deleted.`,
    );
    if (testKey) {
      console.log("Test backup. Links to restore it, valid for one hour:");
      console.log(`RESTORE_FILE_URL=${await store.link(result.key)}`);
      const manifest = result.key.replace(/\.dump\.age$/, ".json");
      console.log(`RESTORE_MANIFEST_URL=${await store.link(manifest)}`);
    }
    if (result.suspicious) {
      await sendAlert(
        "data seems to be missing from the database",
        "The backup was made, but a company is missing, or there is less than half the data of the last " +
          "backups. Check in the developer panel that every company is there.\n\n" +
          "This is only normal if the daily job deleted a closed company in the last 7 days. If it " +
          "did not, data may have been lost: see how to restore a backup in docs/HOSTING.md.\n\n" +
          "No old backup was deleted today.",
      );
    }
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
    const step = error instanceof BackupError ? error.step : "send the notice";
    await sendAlert(
      "tonight's backup failed",
      `It failed to ${step}. The previous backups are still stored.\n\n` +
        "The full error is in the logs of the backup job.",
    );
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
