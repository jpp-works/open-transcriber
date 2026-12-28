import { execFileSync, spawnSync } from "node:child_process";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import { writeSeed } from "@/prisma/seed/write";
import { checkBackups } from "@/server/backups/check";
import { backupKeys, type Manifest } from "@/server/backups/policy";
import { prepareRestored, restoreBackup } from "@/server/backups/restore";
import { BackupError, runBackup } from "@/server/backups/run";
import { backupStore, type BackupStore } from "@/server/backups/store";
import { resetTestDb, testDb } from "@/tests/integration/db";

// End-to-end backups with fictitious data: real Postgres 18, pg_dump and age, and a local bucket
// standing in for the real one.

const SOURCE = process.env.TEST_DATABASE_URL!;
const NOW = new Date("2026-12-13T02:00:00Z");
const DAY = 24 * 60 * 60_000;
const store = backupStore()!;

let folder: string;
let keyFile: string;
let publicKey: string;
let exampleId: string;
let otherId: string;
let databases = 0;

/** A new key pair, like the one the owner creates. */
function newKey(name: string, options: string[] = []) {
  const file = join(folder, name);
  execFileSync("age-keygen", [...options, "-o", file], { stdio: "ignore" });
  return { file, publicKey: execFileSync("age-keygen", ["-y", file], { encoding: "utf8" }).trim() };
}

async function emptyDatabase() {
  const name = `restored_${++databases}`;
  await testDb.$executeRawUnsafe(`CREATE DATABASE ${name}`);
  const url = new URL(SOURCE);
  url.pathname = `/${name}`;
  return url.toString();
}

/** A fingerprint of each table's content: two identical databases give the same one. */
async function contents(url: string) {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  try {
    const tables = await db.$queryRaw<{ name: string }[]>`
      select tablename as name from pg_tables where schemaname = 'public' order by 1`;
    const prints: Record<string, string | null> = {};
    for (const { name } of tables) {
      const [row] = await db.$queryRawUnsafe<{ print: string | null }[]>(
        `select md5(string_agg(t::text, '|' order by t::text)) as print from "${name}" t`,
      );
      prints[name] = row!.print;
    }
    return prints;
  } finally {
    await db.$disconnect();
  }
}

const backup = (over: Partial<Parameters<typeof runBackup>[0]> = {}) =>
  runBackup({ databaseUrl: SOURCE, store, publicKey, now: NOW, ...over });

async function restore(key: string, targetUrl: string, identityFile = keyFile) {
  const work = await mkdtemp(join(folder, "restore-"));
  const encryptedFile = join(work, "backup.age");
  await store.getFile(key, encryptedFile);
  const manifest = JSON.parse(await store.getText(key.replace(".dump.age", ".json"))) as Manifest;
  return restoreBackup({ targetUrl, identityFile, encryptedFile, manifest, folder: work });
}

/** Swaps pg_dump for one that misbehaves, only during `work`. */
async function withPgDump(script: string, work: () => Promise<void>) {
  const bin = await mkdtemp(join(folder, "bin-"));
  await writeFile(join(bin, "pg_dump"), `#!/bin/sh\n${script}\n`);
  await chmod(join(bin, "pg_dump"), 0o755);
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
  try {
    await work();
  } finally {
    process.env.PATH = path;
  }
}

const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: unknown) => (error instanceof BackupError ? error.step : String(error)),
  );

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "backup-tests-"));
  ({ file: keyFile, publicKey } = newKey("key.txt"));
  await resetTestDb();
  ({ exampleId, otherId } = await writeSeed(testDb, { regular: "x", temporary: "y" }, "d@x.test"));
  // Both sides of a closing company: with the date already past, and reactivated later.
  await testDb.company.update({
    where: { id: otherId },
    data: { status: "CLOSING", deletionScheduledAt: new Date("2026-12-12T00:00:00Z") },
  });
  const user = await testDb.user.findFirstOrThrow();
  await testDb.session.create({
    data: { id: "s", token: "t", userId: user.id, expiresAt: new Date("2030-01-01") },
  });
});

beforeEach(async () => {
  for (const prefix of ["backups/", "copias/", "test/", "proof/", "purged/"])
    await store.remove(await store.list(prefix));
});

afterAll(async () => {
  await testDb.$disconnect();
  await rm(folder, { recursive: true, force: true });
});

describe("back up and restore", () => {
  it("with BACKUP_FOLDER, the new backup, the clean-up, the daily check and the restore use that folder", async () => {
    vi.stubEnv("BACKUP_FOLDER", "copias/");
    try {
      const old = await backup({ now: new Date(NOW.getTime() - 40 * DAY) });
      const { key } = await backup();
      expect(key).toBe("copias/2026-12-13T0200Z.dump.age");
      const keys = await store.list("copias/");
      expect(keys).toContain(key);
      expect(keys).not.toContain(old.key);
      expect(await store.list("backups/")).toEqual([]);
      const alert = vi.fn(async () => {});
      await checkBackups(store, NOW, alert);
      expect(alert).not.toHaveBeenCalled();
      expect((await restore(key, await emptyDatabase())).differences).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("a backup restored into an empty database is identical to the original", async () => {
    const { key, manifest } = await backup();
    expect(key).toBe("backups/2026-12-13T0200Z.dump.age");
    expect(manifest.tables.Company).toBe(2);
    const target = await emptyDatabase();
    const result = await restore(key, target);
    expect(result).toEqual({ differences: [], tables: Object.keys(manifest.tables).length });
    expect(await contents(target)).toEqual(await contents(SOURCE));
  });

  it("a classic age key works too", async () => {
    const other = newKey("classic.txt", ["-pq=false"]);
    const { key } = await backup({ publicKey: other.publicKey });
    expect((await restore(key, await emptyDatabase(), other.file)).differences).toEqual([]);
  });

  it("the backup does not open without the right key, and the target database stays empty", async () => {
    const { key } = await backup();
    const target = await emptyDatabase();
    await expect(restore(key, target, newKey("other.txt").file)).rejects.toThrow("age exited");
    expect(await contents(target)).toEqual({});
  });

  it("what goes to the bucket is encrypted and the summary contains no personal data", async () => {
    const { key } = await backup();
    const file = join(folder, "view.age");
    await store.getFile(key, file);
    const raw = (await readFile(file)).toString("latin1");
    expect(raw.startsWith("age-encryption.org/v1")).toBe(true);
    expect(raw).not.toContain("Joana");
    const manifest = await store.getText(key.replace(".dump.age", ".json"));
    expect(manifest).not.toMatch(/Joana|@|Empresa Exemplo/);
  });

  it("the proof phrase opens with the owner's key and is created only once", async () => {
    await backup();
    await backup({ now: new Date(NOW.getTime() + DAY) });
    const proofs = await store.list("proof/");
    expect(proofs).toHaveLength(1);
    const file = join(folder, "proof.age");
    await store.getFile(proofs[0]!, file);
    expect(execFileSync("age", ["-d", "-i", keyFile, file], { encoding: "utf8" })).toContain(
      "This key opens the transcriber backups",
    );
  });

  it("refuses to restore into a database with tables or into the one the app is using", async () => {
    const { key } = await backup();
    const before = await contents(SOURCE);
    await expect(restore(key, SOURCE)).rejects.toThrow("already has tables");
    const target = await emptyDatabase();
    await expect(
      restoreBackup({
        targetUrl: target,
        liveUrl: target,
        identityFile: keyFile,
        encryptedFile: "never read",
        manifest: {} as Manifest,
        folder,
      }),
    ).rejects.toThrow("the database the app is using");
    expect(await contents(SOURCE)).toEqual(before);
  });

  it("preparing the restored database: ends the sessions and lists the companies, without deleting any", async () => {
    const { key } = await backup();
    const target = await emptyDatabase();
    await restore(key, target);
    const review = await prepareRestored(target, [otherId]);
    expect(review.sessionsEnded).toBe(1);
    // The one whose date had passed is still there: it may have been reactivated after the backup.
    expect(review.companies).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: exampleId, status: "ACTIVE", purgedAfterBackup: false }),
        expect.objectContaining({ id: otherId, status: "CLOSING", purgedAfterBackup: true }),
      ]),
    );
    expect(review.companies).toHaveLength(2);
    // The source database does not change.
    expect(await testDb.session.count()).toBe(1);
    expect(review.people).toContainEqual({
      name: "Joana Faria",
      company: expect.any(String),
      access: "USER",
    });
    // Only once: after the app opens with it, it is the real database.
    await expect(prepareRestored(target, [])).rejects.toThrow("already prepared");
  });

  it("a restored database that came out different cannot be prepared", async () => {
    const { key, manifest } = await backup();
    const target = await emptyDatabase();
    const encryptedFile = join(folder, "different.age");
    await store.getFile(key, encryptedFile);
    const other = { ...manifest, tables: { ...manifest.tables, Company: 9 } };
    const options = { targetUrl: target, identityFile: keyFile, encryptedFile, folder };
    const result = await restoreBackup({ ...options, manifest: other });
    expect(result.differences).toEqual(["Company: 9 → 2"]);
    await expect(prepareRestored(target, [])).rejects.toThrow("Nothing changed");
  });

  it("preparing refuses a database whose restore was not finished: the sessions stay", async () => {
    await expect(prepareRestored(SOURCE, [])).rejects.toThrow("Nothing changed");
    expect(await testDb.session.count()).toBe(1);
  });

  it("restores over an encrypted connection, with the server's own certificate", async () => {
    const { key } = await backup();
    const target = `${await emptyDatabase()}&sslmode=require`;
    expect((await restore(key, target)).differences).toEqual([]);
    expect((await prepareRestored(target, [])).sessionsEnded).toBe(1);
  });
});

describe("when something fails", () => {
  const nothingSaved = async () => expect(await store.list("backups/")).toEqual([]);

  it("pg_dump fails halfway: no backup is left behind", async () => {
    await withPgDump('for a; do f=$a; done; echo PGDMP > "$f"; exit 1', async () => {
      expect(await failure(backup())).toBe("copy the database");
    });
    await nothingSaved();
  });

  it("a database without tables does not produce a backup", async () => {
    expect(await failure(backup({ databaseUrl: await emptyDatabase() }))).toBe("copy the database");
    await nothingSaved();
  });

  it("a truncated file is rejected before being sent", async () => {
    const real = execFileSync("which", ["pg_dump"], { encoding: "utf8" }).trim();
    const cut = `${real} "$@" || exit 1
for a; do f=$a; done
head -c $(($(wc -c < "$f") - 2000)) "$f" > "$f.cut" && mv "$f.cut" "$f"`;
    await withPgDump(cut, async () => {
      expect(await failure(backup())).toBe("check the backup");
    });
    await nothingSaved();
  });

  it("the upload arrives different: the new backup is removed and the old ones stay", async () => {
    const old = backupKeys(new Date(NOW.getTime() - 40 * DAY));
    await store.putText(old.dump, "old");
    await store.putText(old.manifest, JSON.stringify({ real: {} }));
    const broken: BackupStore = {
      ...store,
      getFile: async (_, path) => writeFile(path, "something else"),
    };
    expect(await failure(backup({ store: broken }))).toBe("upload to the bucket");
    expect((await store.list("backups/")).sort()).toEqual([old.dump, old.manifest].sort());
  });

  it("a private key in place of the public one is rejected, without showing it", async () => {
    const secret = /AGE-SECRET-KEY-\S+/.exec(await readFile(keyFile, "utf8"))![0];
    const error = await backup({ publicKey: secret }).catch((e: BackupError) => e);
    expect(error).toMatchObject({ step: "read the public key" });
    expect(`${error} ${(error as BackupError).cause}`).not.toContain(secret);
    await nothingSaved();
  });
});

describe("old backups", () => {
  const put = async (daysAgo: number, Member = 1) => {
    const keys = backupKeys(new Date(NOW.getTime() - daysAgo * DAY));
    await store.putText(keys.dump, "old");
    await store.putText(keys.manifest, JSON.stringify({ real: { Member } }));
    return keys.dump;
  };

  it("only those older than 30 days are removed, once there is a good new one", async () => {
    const [old, limit, recent] = [await put(31), await put(30), await put(1)];
    const result = await backup();
    expect(result).toMatchObject({ suspicious: false, removed: 2 });
    const left = await store.list("backups/");
    expect(left).not.toContain(old);
    expect(left).toEqual(expect.arrayContaining([limit, recent, result.key]));
  });

  it("a backup with much less data is kept, but deletes no old one", async () => {
    const old = await put(31);
    await put(1, 1_000_000);
    const result = await backup();
    expect(result).toMatchObject({ suspicious: true, removed: 0 });
    expect(await store.list("backups/")).toEqual(expect.arrayContaining([old, result.key]));
  });

  it("losing real data is noticed, even with demo visits", async () => {
    const first = (await backup()).manifest.real;
    expect(first).toMatchObject({ Company: 2, Member: await testDb.member.count() });
    const both = { id: { in: [exampleId, otherId] } };
    await testDb.company.updateMany({ where: both, data: { isDemo: true } });
    const later = { now: new Date(NOW.getTime() + DAY) };
    const result = await backup(later).finally(() =>
      testDb.company.updateMany({ where: both, data: { isDemo: false } }),
    );
    expect(result.manifest.tables.Company).toBe(2);
    expect(result).toMatchObject({ suspicious: true, removed: 0 });
  });

  it("a company that disappears is noticed; if the daily job deleted it, that is normal", async () => {
    const before = (await backup()).manifest.real.Company!;
    await testDb.company.update({ where: { id: otherId }, data: { isDemo: true } });
    const log = { entityType: "Company", entityId: otherId, action: "company.purged" };
    try {
      const lost = await backup({ now: new Date(NOW.getTime() + DAY) });
      expect(lost.manifest.real.Company).toBe(before - 1);
      expect(lost.suspicious).toBe(true);
      await testDb.auditLog.create({ data: log });
      const purged = await backup({ now: new Date(NOW.getTime() + 2 * DAY) });
      expect(purged.manifest.real.Company).toBe(before);
      expect(purged.suspicious).toBe(false);
    } finally {
      await testDb.auditLog.deleteMany({ where: log });
      await testDb.company.update({ where: { id: otherId }, data: { isDemo: false } });
    }
  });

  it("the backup of a restore test goes in another folder and is removed after a day", async () => {
    const { key } = await backup({ prefix: "test/" });
    expect(key).toBe("test/2026-12-13T0200Z.dump.age");
    expect(await store.list("backups/")).toEqual([]);
    await backup({ now: new Date(NOW.getTime() + DAY / 2) });
    expect(await store.list("test/")).toHaveLength(2);
    await backup({ now: new Date(NOW.getTime() + 2 * DAY) });
    expect(await store.list("test/")).toEqual([]);
  });
});

describe("the commands", () => {
  const run = (script: string, env: Record<string, string> = {}) => {
    const result = spawnSync("pnpm", [script], {
      encoding: "utf8",
      env: {
        ...process.env,
        RECALL_MODE: "simulated",
        // Without a Resend key nothing is sent: a notice that should go out shows up as an error.
        RESEND_API_KEY: "",
        ...env,
      },
    });
    return { code: result.status, output: result.stdout + result.stderr };
  };
  // In the container: the public key file is replaced by the one of these tests.
  beforeAll(() => writeFile("backups/public-key.txt", `${publicKey}\n`));
  const BROKEN_DB = "postgresql://transcriber:segredo@db:5432/does_not_exist";
  const ALERT = "Notice not sent";

  it("backup:run, backup:restore and backup:prepare, end to end", async () => {
    const made = run("backup:run");
    expect(made.output).toContain("Backup done: backups/");
    expect(made.code).toBe(0);
    const target = await emptyDatabase();
    const env = { RESTORE_TARGET_URL: target, RESTORE_IDENTITY_FILE: keyFile };
    const restored = run("backup:restore", env);
    expect(restored.output).toContain("Identical to the backed-up database");
    expect(restored.code).toBe(0);
    expect(await contents(target)).toEqual(await contents(SOURCE));
    expect(run("backup:prepare", env).output).toContain("sessionsEnded: 1");
    expect(run("backup:restore", env).output).toContain("already has tables");
  });

  it("a failed backup tries to notify and exits with an error, without showing the database password", () => {
    const failed = run("backup:run", { DATABASE_URL: BROKEN_DB });
    expect(failed.output).toContain("failed to copy the database");
    expect(failed.output).toContain(ALERT);
    expect(failed.output).not.toContain("segredo");
    expect(failed.code).toBe(1);
  });

  it("without the public key file, says what failed", async () => {
    await rm("backups/public-key.txt");
    const failed = run("backup:run");
    await writeFile("backups/public-key.txt", publicKey);
    expect(failed.output).toContain("failed to read the public key");
    expect(failed.output).toContain(ALERT);
  });

  it("restore test: another key, and it restores with the temporary links only", async () => {
    const test = newKey("test-only.txt");
    const made = run("backup:run", { BACKUP_TEST_PUBLIC_KEY: test.publicKey });
    expect(made.output).toContain("Backup done: test/");
    expect(await store.list("backups/")).toEqual([]);
    const link = (name: string) => new RegExp(`${name}=(\\S+)`).exec(made.output)![1]!;
    const restored = run("backup:restore", {
      BACKUP_S3_BUCKET: "",
      RESTORE_FILE_URL: link("RESTORE_FILE_URL"),
      RESTORE_MANIFEST_URL: link("RESTORE_MANIFEST_URL"),
      RESTORE_TARGET_URL: await emptyDatabase(),
      RESTORE_IDENTITY_FILE: test.file,
    });
    expect(restored.output).toContain("Identical to the backed-up database");
  });

  it("the daily job checks the backup even if deleting companies fails", async () => {
    const failed = run("jobs:purge", { DATABASE_URL: BROKEN_DB });
    expect(failed.output).toContain(ALERT);
    expect(failed.code).toBe(1);
  });

  it("on Railway, without the bucket variables, the daily job warns", () => {
    const env = { BACKUP_S3_BUCKET: "", RAILWAY_ENVIRONMENT_NAME: "production" };
    const failed = run("jobs:purge", { ...env, DATABASE_URL: BROKEN_DB });
    expect(failed.output).toContain("The BACKUP_S3_ variables are missing");
    expect(failed.output).toContain(ALERT);
  });

  // These two last: they really delete the company.
  it("with the bucket unreachable, the daily job still deletes the companies; the next day it stores the list", async () => {
    const failed = run("jobs:purge", { BACKUP_S3_ENDPOINT: "http://bucket:1" });
    expect(failed.output).toContain("1 company(ies) deleted");
    expect(failed.output).toContain(ALERT);
    expect(failed.code).toBe(1);
    expect(await testDb.company.findUnique({ where: { id: otherId } })).toBeNull();

    await backup({ now: new Date() });
    const next = run("jobs:purge");
    expect(next.output).toContain("Today's backup exists.");
    expect(await store.list("purged/")).toEqual([`purged/${otherId}.json`]);
  });

  it("without today's backup and with emails failing, the list of deleted companies is still stored", async () => {
    const failed = run("jobs:purge");
    expect(failed.output).toContain("Today's backup is MISSING.");
    expect(failed.output).toContain(ALERT);
    expect(failed.code).toBe(1);
    expect(await store.list("purged/")).toEqual([`purged/${otherId}.json`]);
  });
});
