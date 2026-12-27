import { hashPassword } from "better-auth/crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { EMAIL_DOMAIN } from "@/prisma/seed/example-company";
import { writeSeed } from "@/prisma/seed/write";
import { authBrowser } from "@/tests/integration/auth-browser";
import { resetTestDb, testDb } from "@/tests/integration/db";

// Password recovery email limit, per address, through direct requests (/api/auth/*). The screen
// goes through the same places and is in tests/e2e/auth.spec.ts.

const mocks = vi.hoisted(() => {
  process.env.BETTER_AUTH_URL = "http://localhost:3300";
  process.env.BETTER_AUTH_SECRET = "segredo-so-dos-testes-0123456789abcdef";
  process.env.BETTER_AUTH_TRUSTED_ORIGINS = "http://localhost:3300";
  // Every request comes from the same IP: only the per-email limit remains.
  process.env.AUTH_IP_RATE_LIMIT = "off";
  return {
    sent: [] as { to: string; text: string }[],
    /** What was left for after the response (Next's `after`). */
    later: [] as (() => Promise<void>)[],
    fail: false,
  };
});
vi.mock("@/server/data/db", async () => {
  const { testDb } = await import("@/tests/integration/db");
  return { prisma: testDb };
});
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: (task: () => Promise<void>) => {
    mocks.later.push(task);
  },
}));
vi.mock("@/server/email/send", () => ({
  sendEmail: async (email: { to: string; text: string }) => {
    if (mocks.fail) throw new Error("email service down");
    mocks.sent.push(email);
  },
}));

const { auth } = await import("./better-auth");
const { RESET_WINDOW_MS, takeResetRequest } = await import("./reset-requests");

const at = (name: string) => `${name}@${EMAIL_DOMAIN}`;
const JOANA = at("joana.faria");
const NOBODY = at("ninguem");
const SCREEN = "/pt/repor-password";
const ask = async (email: unknown, redirectTo: unknown = SCREEN) => {
  const { status, json } = await authBrowser(auth).post("/request-password-reset", {
    email,
    redirectTo,
  });
  return { status, json };
};
/** Runs what was left for after the response. */
const afterwards = async () => {
  for (const task of mocks.later.splice(0)) await task();
};
const rows = () => testDb.rateLimit.findMany({ where: { key: { startsWith: "reset-request:" } } });

beforeAll(async () => {
  await resetTestDb();
  const hash = await hashPassword("Exemplo-2026-repor");
  await writeSeed(testDb, { regular: hash, temporary: hash }, "developer@transcriber.test");
});

beforeEach(async () => {
  mocks.sent.length = 0;
  mocks.later.length = 0;
  mocks.fail = false;
  await testDb.rateLimit.deleteMany();
});

afterAll(async () => {
  await testDb.$disconnect();
});

describe("recovery email limit, per address", () => {
  it("the 4th request in an hour is rejected and no email goes out", async () => {
    for (let i = 0; i < 3; i++) expect((await ask(JOANA)).status).toBe(200);
    const refused = await ask(JOANA);
    expect(refused.status).toBe(429);
    expect(refused.json).toMatchObject({ code: "RESET_LIMIT" });
    await afterwards();
    expect(mocks.sent.map((e) => e.to)).toEqual([JOANA, JOANA, JOANA]);
  });

  it("20 requests at the same time: only 3 emails go out", async () => {
    await Promise.all(Array.from({ length: 20 }, () => ask(JOANA)));
    await afterwards();
    expect(mocks.sent).toHaveLength(3);
  });

  it("with and without an account the answers are the same, before and after the limit", async () => {
    for (let i = 0; i < 5; i++) expect(await ask(NOBODY)).toEqual(await ask(JOANA));
    await afterwards();
    expect(mocks.sent.filter((e) => e.to !== JOANA)).toEqual([]);
  });

  it("upper case gives no new requests, and one email's limit does not affect another", async () => {
    for (const email of [JOANA, JOANA.toUpperCase(), at("Joana.Faria")]) await ask(email);
    expect((await ask(JOANA)).status).toBe(429);
    expect((await ask(at("rui.almeida"))).status).toBe(200);
  });

  it("after an hour it accepts again; insisting does not extend it", async () => {
    const now = new Date("2026-12-23T10:00:00Z").getTime();
    const take = (time: number) => takeResetRequest(testDb, JOANA, time);
    for (let i = 0; i < 3; i++) expect(await take(now)).toBe(true);
    expect(await take(now + RESET_WINDOW_MS - 1)).toBe(false);
    expect(await take(now + RESET_WINDOW_MS)).toBe(true);
  });

  it("a link that does not open the password screen is rejected and spends no requests", async () => {
    for (const target of [undefined, "", "/pt/agenda", `${SCREEN}?x=1`, "https://mau.example"]) {
      const { status } = await authBrowser(auth).post("/request-password-reset", {
        email: JOANA,
        ...(target === undefined ? {} : { redirectTo: target }),
      });
      expect([400, 403]).toContain(status);
    }
    expect(await rows()).toHaveLength(0);
    expect(mocks.later).toHaveLength(0);
    expect((await ask(JOANA, "/en/reset-password")).status).toBe(200);
  });

  it("what is not an email is rejected and not stored", async () => {
    for (const email of ["sem-arroba", 123, null, `${"a".repeat(5000)}@exemplo.test`]) {
      expect((await ask(email)).status).toBe(400);
    }
    expect(await rows()).toHaveLength(0);
  });

  it("stores only a hash of the email", async () => {
    await ask(NOBODY);
    const [row] = await rows();
    expect(row!.key).toMatch(/^reset-request:[0-9a-f]{64}$/);
  });
});

describe("the answer does not say whether the account exists", () => {
  it("does not wait for the email: it goes out afterwards", async () => {
    expect((await ask(JOANA)).status).toBe(200);
    expect(mocks.sent).toHaveLength(0);
    await afterwards();
    expect(mocks.sent).toHaveLength(1);
    expect(mocks.sent[0]!.text).toContain("/reset-password/");
  });

  it("if sending fails, the answer is the same and the error goes to the log", async () => {
    mocks.fail = true;
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await ask(JOANA)).toEqual(await ask(NOBODY));
    await afterwards();
    expect(log).toHaveBeenCalledWith("[email] password recovery failed", expect.any(Error));
    log.mockRestore();
  });
});
