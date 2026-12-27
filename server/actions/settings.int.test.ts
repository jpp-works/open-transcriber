import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { writeSeed } from "@/prisma/seed/write";
import { resetTestDb, testDb } from "@/tests/integration/db";

// Admin › Assistant and integrations (only the admin saves; the assistant and the summary use them)
// and Admin › Settings (name, logo in a temporary folder, language and time zone).

const mocks = vi.hoisted(() => ({ ctx: null as unknown }));
vi.mock("@/server/auth/session", () => ({
  getCtx: async () => mocks.ctx,
  getActionCtx: async () => mocks.ctx,
}));
vi.mock("@/server/data/db", async () => {
  const { testDb } = await import("@/tests/integration/db");
  const { scopeToCompany } = await import("@/server/data/scoped");
  return { prisma: testDb, forCompany: (id: string) => scopeToCompany(testDb, id) };
});

const storageDir = await mkdtemp(join(tmpdir(), "transcriber-storage-"));
process.env.STORAGE_DIR = storageDir;

const { saveBotSettingsAction, saveCompanySettingsAction, saveSummarySettingsAction } =
  await import("./settings");
const { GET: getLogo } = await import("@/app/api/logo/route");
const { loadSettings } = await import("@/server/meetings/settings");

let companyId: string;
const as = (role: "USER" | "ADMIN") => {
  mocks.ctx = {
    kind: "member",
    role,
    memberId: "m",
    userId: "u",
    companyId,
    managedProjectIds: new Set(),
  };
};

beforeAll(async () => {
  await resetTestDb();
  ({ exampleId: companyId } = await writeSeed(
    testDb,
    { regular: "x", temporary: "y" },
    "d@x.test",
  ));
}, 120_000);

afterAll(async () => {
  await testDb.$disconnect();
  await rm(storageDir, { recursive: true, force: true });
});

describe("assistant and summary settings", () => {
  it("with nothing stored, the defaults apply", async () => {
    expect(await loadSettings(testDb, companyId)).toMatchObject({
      botName: "Notas · Empresa Exemplo, Lda.",
      waitingRoomMinutes: 10,
      autoJoin: true,
      summaryLanguage: null,
      include: { decisions: true, tasks: true, openPoints: true },
    });
  });

  it("in an English-speaking company, the assistant joins with its name and message in English", async () => {
    const english = await testDb.company.create({
      data: { name: "Example Works Ltd", defaultLocale: "en" },
    });
    expect(await loadSettings(testDb, english.id)).toMatchObject({
      botName: "Notes · Example Works Ltd",
      joinMessage:
        "Please note that this meeting is being recorded and transcribed for record-keeping. The summary will be shared with participants.",
    });
  });

  it("only the admin saves; values outside the allowed ones are rejected", async () => {
    const bot = {
      botName: "Atas · Exemplo",
      joinMessage: "Esta reunião é gravada.",
      waitingRoomMinutes: 5,
      autoJoin: false,
    };
    as("USER");
    expect(await saveBotSettingsAction(bot)).toEqual({ ok: false, error: "forbidden" });
    as("ADMIN");
    expect(await saveBotSettingsAction({ ...bot, waitingRoomMinutes: 7 })).toEqual({
      ok: false,
      error: "invalidInput",
    });
    expect(await saveBotSettingsAction({ ...bot, botName: "  " })).toEqual({
      ok: false,
      error: "invalidInput",
    });
    expect(await saveBotSettingsAction(bot)).toEqual({ ok: true });
    expect(
      await saveSummarySettingsAction({
        instructions: "  Destaca prazos.  ",
        includeDecisions: true,
        includeTasks: false,
        includeOpenPoints: false,
        language: "en",
      }),
    ).toEqual({ ok: true });
    expect(await loadSettings(testDb, companyId)).toMatchObject({
      botName: "Atas · Exemplo",
      joinMessage: "Esta reunião é gravada.",
      waitingRoomMinutes: 5,
      autoJoin: false,
      summaryInstructions: "Destaca prazos.",
      include: { decisions: true, tasks: false, openPoints: false },
      summaryLanguage: "en",
    });
    expect(
      await testDb.auditLog.count({ where: { companyId, entityType: "CompanySettings" } }),
    ).toBe(2);
  });
});

describe("company settings", () => {
  const values = {
    companyName: "Empresa Exemplo, S.A.",
    showLogo: true,
    defaultLocale: "en",
    timeZone: "Atlantic/Azores",
  };
  const formOf = (data: unknown, extra: Record<string, Blob | string> = {}) => {
    const form = new FormData();
    form.set("values", JSON.stringify(data));
    for (const [key, value] of Object.entries(extra)) form.set(key, value);
    return form;
  };
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const company = () => testDb.company.findUniqueOrThrow({ where: { id: companyId } });
  const logo = (key: string | null) =>
    getLogo(new Request(`http://x/api/logo?k=${encodeURIComponent(key ?? "")}`));

  it("only the admin saves; an empty name and an invented time zone are rejected", async () => {
    as("USER");
    expect(await saveCompanySettingsAction(formOf(values))).toEqual({
      ok: false,
      error: "forbidden",
    });
    as("ADMIN");
    for (const bad of [{ companyName: "  " }, { timeZone: "Lua/Base" }]) {
      expect(await saveCompanySettingsAction(formOf({ ...values, ...bad }))).toEqual({
        ok: false,
        error: "invalidInput",
      });
    }
  });

  it("logo: PNG or SVG by content, up to 1 MB", async () => {
    as("ADMIN");
    const fake = new File(["<script>alert(1)</script>"], "logo.png", { type: "image/png" });
    expect(await saveCompanySettingsAction(formOf(values, { logo: fake }))).toEqual({
      ok: false,
      error: "logoType",
    });
    const big = new File([new Uint8Array(1024 * 1024 + 1)], "logo.png", { type: "image/png" });
    expect(await saveCompanySettingsAction(formOf(values, { logo: big }))).toEqual({
      ok: false,
      error: "logoSize",
    });
    expect((await company()).logoKey).toBeNull();
  });

  it("saves everything at once; the logo is served only to people in the company, with the current key", async () => {
    as("ADMIN");
    const file = new File([png], "logo.png", { type: "image/png" });
    expect(await saveCompanySettingsAction(formOf(values, { logo: file }))).toEqual({ ok: true });
    const saved = await company();
    expect(saved).toMatchObject({
      name: "Empresa Exemplo, S.A.",
      showLogo: true,
      defaultLocale: "en",
      timeZone: "Atlantic/Azores",
    });
    expect(saved.logoKey).toMatch(new RegExp(`^companies/${companyId}/logo-.+\\.png$`));

    const ok = await logo(saved.logoKey);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("Content-Type")).toBe("image/png");
    expect(ok.headers.get("Content-Security-Policy")).toContain("sandbox");
    expect(new Uint8Array(await ok.arrayBuffer())).toEqual(png);
    expect((await logo("companies/outra/logo.png")).status).toBe(404);
    mocks.ctx = { ...(mocks.ctx as object), companyId: "outra-empresa" };
    expect((await logo(saved.logoKey)).status).toBe(404);
    mocks.ctx = null;
    expect((await logo(saved.logoKey)).status).toBe(401);

    // Replacing it with an SVG deletes the old image; removing clears the key.
    as("ADMIN");
    const svg = new File(
      ['<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>'],
      "l.svg",
    );
    expect(await saveCompanySettingsAction(formOf(values, { logo: svg }))).toEqual({ ok: true });
    const replaced = await company();
    expect(replaced.logoKey).toMatch(/\.svg$/);
    expect((await logo(replaced.logoKey)).headers.get("Content-Type")).toBe("image/svg+xml");
    as("ADMIN");
    expect((await logo(saved.logoKey)).status).toBe(404);
    expect(await saveCompanySettingsAction(formOf(values, { removeLogo: "1" }))).toEqual({
      ok: true,
    });
    expect((await company()).logoKey).toBeNull();
    expect(await testDb.auditLog.count({ where: { companyId, action: "settings.company" } })).toBe(
      3,
    );
  });
});
