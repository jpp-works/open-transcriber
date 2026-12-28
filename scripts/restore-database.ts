// Restores a backup into a NEW database: `pnpm backup:restore` restores and checks; `pnpm
// backup:prepare` ends the sessions and lists what to review before opening the app. Variables:
// RESTORE_TARGET_URL (the new database); RESTORE_IDENTITY_FILE (private key file); the backup comes
// from the bucket (BACKUP_S3_*; RESTORE_KEY, or the most recent one) or from temporary links
// (RESTORE_FILE_URL and RESTORE_MANIFEST_URL).
import "dotenv/config";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { purgedCompanyIds } from "../server/backups/check";
import { backupFolder, goodBackups, type Manifest } from "../server/backups/policy";
import { prepareRestored, restoreBackup } from "../server/backups/restore";
import { backupStore } from "../server/backups/store";
import { sha256 } from "../server/backups/tools";

function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is missing.`);
  return value;
}

async function download(url: string) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`The backup link did not open (${response.status}).`);
  return Buffer.from(await response.arrayBuffer());
}

/** Fetches the backup and its summary; checks that the file is the one that left production. */
async function fetchBackup(file: string): Promise<Manifest> {
  let manifest: Manifest;
  if (process.env.RESTORE_FILE_URL) {
    await writeFile(file, await download(process.env.RESTORE_FILE_URL));
    manifest = JSON.parse((await download(required("RESTORE_MANIFEST_URL"))).toString());
  } else {
    const store = backupStore();
    if (!store) throw new Error("The bucket (BACKUP_S3_) or the backup links are missing.");
    const latest = goodBackups(await store.list(backupFolder()))[0]?.dump;
    const key = process.env.RESTORE_KEY || latest;
    if (!key) throw new Error("There are no backups in the bucket.");
    console.log(`Backup: ${key}`);
    await store.getFile(key, file);
    manifest = JSON.parse(await store.getText(key.replace(/\.dump\.age$/, ".json")));
  }
  if ((await sha256(file)) !== manifest.sha256) throw new Error("The backup file has changed.");
  return manifest;
}

async function restore() {
  const started = Date.now();
  const folder = await mkdtemp(join(tmpdir(), "restore-"));
  try {
    const encryptedFile = join(folder, "backup.dump.age");
    const manifest = await fetchBackup(encryptedFile);
    const result = await restoreBackup({
      targetUrl: required("RESTORE_TARGET_URL"),
      liveUrl: process.env.DATABASE_URL,
      identityFile: required("RESTORE_IDENTITY_FILE"),
      encryptedFile,
      manifest,
      folder,
    });
    const seconds = Math.round((Date.now() - started) / 1000);
    console.log(
      `Backup from ${manifest.takenAt} restored in ${seconds} s: ${result.tables} tables.`,
    );
    if (result.differences.length > 0) {
      console.error("DIFFERENT from the backed-up database:", result.differences);
      process.exitCode = 1;
    } else {
      console.log(
        "Identical to the backed-up database: rows of each table, indexes, keys and migrations.",
      );
    }
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

async function prepare() {
  const targetUrl = required("RESTORE_TARGET_URL");
  const store = backupStore();
  if (!store)
    console.warn("Without the bucket: cannot tell which companies were deleted after the backup.");
  const review = await prepareRestored(targetUrl, store ? await purgedCompanyIds(store) : []);
  console.table(review.companies);
  console.table(review.people);
  console.log({
    ...review,
    companies: review.companies.length,
    people: review.people.length,
  });
}

(process.argv[2] === "prepare" ? prepare() : restore()).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
