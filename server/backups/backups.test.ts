import { afterEach, describe, expect, it, vi } from "vitest";
import { sendAlert } from "./alert";
import { checkBackups } from "./check";
import {
  backupFolder,
  backupKeys,
  daysWithBackup,
  expiredKeys,
  goodBackups,
  isSuspicious,
} from "./policy";
import { compare } from "./restore";
import type { BackupStore } from "./store";
import { pgEnv } from "./tools";

// Backup rules: what counts as a good backup, what is deleted and when to warn.

const DAY = 24 * 60 * 60_000;
const at = (iso: string) => new Date(iso);
const copy = (iso: string) => Object.values(backupKeys(at(iso)));
const storeWith = (keys: string[]) => ({ list: async () => keys }) as unknown as BackupStore;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("which backups count", () => {
  it("only complete ones: without the summary, the backup did not reach the end", () => {
    const [dump] = copy("2026-12-12T02:00:00Z");
    const keys = [dump!, ...copy("2026-12-11T02:00:00Z"), ...copy("2026-12-13T02:00:00Z")];
    expect(goodBackups(keys).map((b) => b.at.toISOString().slice(0, 10))).toEqual([
      "2026-12-13",
      "2026-12-11",
    ]);
  });

  it("only those older than 30 days are deleted, and never files that are not backups", () => {
    const old = copy("2026-11-12T01:59:00Z");
    const keys = [...old, ...copy("2026-11-12T02:00:00Z"), "backups/notas.txt", "purged/x.json"];
    expect(expiredKeys(keys, at("2026-12-12T02:00:00Z"))).toEqual(old);
  });

  it("less than half the rows of an essential table is suspicious; the first backup never is", () => {
    const recent = [
      { Company: 2, Task: 10 },
      { Company: 2, Task: 4 },
    ];
    expect(isSuspicious({ Company: 2, Task: 4 }, recent)).toBe(true);
    expect(isSuspicious({ Company: 0, Task: 10 }, recent)).toBe(true);
    expect(isSuspicious({ Company: 2, Task: 5 }, recent)).toBe(false);
    expect(isSuspicious({ Company: 0, Task: 0 }, [])).toBe(false);
  });

  it("a single missing company is enough to be suspicious", () => {
    expect(isSuspicious({ Company: 2, Task: 9 }, [{ Company: 3, Task: 10 }])).toBe(true);
    expect(isSuspicious({ Company: 3, Task: 9 }, [{ Company: 3, Task: 10 }])).toBe(false);
  });

  it("counts the days of the week with a backup, not the number of backups", () => {
    const keys = [...copy("2026-12-14T02:00:00Z"), ...copy("2026-12-14T09:00:00Z")];
    for (let i = 2; i < 9; i++)
      keys.push(...copy(new Date(Date.UTC(2026, 11, 14 - i)).toISOString()));
    expect(daysWithBackup(keys, at("2026-12-14T03:00:00Z"))).toBe(6);
  });
});

describe("daily job notices", () => {
  const alertsAt = async (now: string, keys: string[]) => {
    const alert = vi.fn(async (subject: string) => void subject);
    await checkBackups(storeWith(keys), at(now), alert);
    return alert.mock.calls.map(([subject]) => subject);
  };
  const week = Array.from({ length: 7 }, (_, i) =>
    copy(new Date(at("2026-12-14T02:00:00Z").getTime() - i * DAY).toISOString()),
  ).flat();

  it("with tonight's backup it does not warn; with only yesterday's it does", async () => {
    expect(await alertsAt("2026-12-12T03:00:00Z", copy("2026-12-12T02:00:00Z"))).toEqual([]);
    expect(await alertsAt("2026-12-12T03:00:00Z", copy("2026-12-11T02:00:00Z"))).toEqual([
      "tonight's backup is missing",
    ]);
  });

  it("on Mondays says how many were made during the week", async () => {
    expect(await alertsAt("2026-12-14T03:00:00Z", week)).toEqual(["7 of 7 made this week"]);
    expect(await alertsAt("2026-12-14T03:00:00Z", week.slice(2))).toEqual([
      "tonight's backup is missing",
      "6 of 7 made this week",
    ]);
  });

  it("if Monday's email fails, the logs still say there is a backup and the error is not lost", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const alert = async () => Promise.reject(new Error("email rejected"));
    await expect(checkBackups(storeWith(week), at("2026-12-14T03:00:00Z"), alert)).rejects.toThrow(
      "email rejected",
    );
    expect(log).toHaveBeenCalledWith("Today's backup exists.");
  });
});

describe("folder of the backups in the bucket", () => {
  it("is backups/ unless BACKUP_FOLDER says another one", () => {
    expect(backupFolder({})).toBe("backups/");
    expect(backupFolder({ BACKUP_FOLDER: "copias/" })).toBe("copias/");
  });

  it.each(["", "copias", "/", "../x/", "a/b/", "test/", "proof/", "purged/"])(
    "refuses %j instead of saving the backups in the wrong place",
    (folder) => {
      expect(() => backupFolder({ BACKUP_FOLDER: folder })).toThrow("BACKUP_FOLDER");
    },
  );
});

describe("notice email", () => {
  const env = {
    RESEND_API_KEY: "re_x",
    EMAIL_FROM: "transcriber <a@exemplo.test>",
    DEVELOPER_EMAIL: "dev@exemplo.test",
  } as unknown as NodeJS.ProcessEnv;

  it("goes to the developer account, without going through the database", async () => {
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
      void init;
      return new Response("{}");
    });
    vi.stubGlobal("fetch", fetch);
    await sendAlert("failed", "Text.", env);
    expect(JSON.parse(fetch.mock.calls[0]![1].body as string)).toEqual({
      from: "transcriber <a@exemplo.test>",
      to: "dev@exemplo.test",
      subject: "transcriber: backups: failed",
      text: "Text.",
    });
  });

  it("fails if configuration is missing or if Resend rejects it", async () => {
    await expect(sendAlert("x", "y", { ...env, RESEND_API_KEY: "" })).rejects.toThrow("missing");
    vi.stubGlobal("fetch", async () => new Response("no", { status: 403 }));
    await expect(sendAlert("x", "y", env)).rejects.toThrow("403");
  });
});

it("the restored database: says what is different", () => {
  const base = { tables: { A: 2, B: 1 }, indexes: 3, constraints: 4, migrations: ["m1"] };
  expect(compare(base, base)).toEqual([]);
  expect(compare(base, { ...base, tables: { A: 1 }, indexes: 2, migrations: [] })).toEqual([
    "A: 2 → 1",
    "B: 1 → missing",
    "indexes: 3 → 2",
    "different migrations",
  ]);
});

it("an invalid database URL fails without showing the password", () => {
  expect(() => pgEnv('"postgresql://u:segredo@host/db"')).toThrow(/^The database URL/);
});

it("the connection for pg_dump: without Prisma's schema parameter and with the right password", () => {
  expect(pgEnv("postgresql://u:p%40ss@host:5433/db?schema=public&sslmode=require")).toEqual({
    PGHOST: "host",
    PGPORT: "5433",
    PGUSER: "u",
    PGPASSWORD: "p@ss",
    PGDATABASE: "db",
    PGSSLMODE: "require",
  });
});
