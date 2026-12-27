import { hashPassword } from "better-auth/crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { EMAIL_DOMAIN, OTHER_COMPANY } from "@/prisma/seed/example-company";
import { writeSeed } from "@/prisma/seed/write";
import { authBrowser } from "@/tests/integration/auth-browser";
import { resetTestDb, testDb } from "@/tests/integration/db";

// Wrong password limit per email, wired into sign-in, through direct requests (/api/auth/*). The
// screen goes through the same places in Better Auth and is in tests/e2e/auth.spec.ts.

const PASSWORD = "Exemplo-2026-login";
const { sent } = vi.hoisted(() => {
  process.env.BETTER_AUTH_URL = "http://localhost:3300";
  process.env.BETTER_AUTH_SECRET = "segredo-so-dos-testes-0123456789abcdef";
  process.env.BETTER_AUTH_TRUSTED_ORIGINS = "http://localhost:3300";
  // Every request comes from the same IP: only the per-email limit remains.
  process.env.AUTH_IP_RATE_LIMIT = "off";
  process.env.PWNED_PASSWORDS_MODE = "simulated";
  return { sent: [] as { to: string; text: string }[] };
});
vi.mock("@/server/data/db", async () => {
  const { testDb } = await import("@/tests/integration/db");
  return { prisma: testDb };
});
vi.mock("@/server/email/send", () => ({
  sendEmail: async (email: { to: string; text: string }) => {
    sent.push(email);
  },
}));

const { auth } = await import("./better-auth");
const { LOGIN_WINDOW_MS, takeLoginAttempt } = await import("./login-attempts");

const at = (name: string) => `${name}@${EMAIL_DOMAIN}`;
const JOANA = at("joana.faria");
const post = (path: string, body: object) => authBrowser(auth).post(path, body);
const enter = async (email: unknown, password: string = PASSWORD) => {
  const { status, code } = await post("/sign-in/email", { email, password });
  return { status, code };
};
const failTimes = async (n: number, email = JOANA) => {
  for (let i = 0; i < n; i++) expect(await enter(email, "errada-123")).toEqual(WRONG);
};
const loginRows = () => testDb.rateLimit.count({ where: { key: { startsWith: "login-failed:" } } });

const WRONG = { status: 401, code: "INVALID_EMAIL_OR_PASSWORD" };
const LOCKED = { status: 429, code: "LOGIN_LOCKED" };

beforeAll(async () => {
  await resetTestDb();
  const hash = await hashPassword(PASSWORD);
  await writeSeed(testDb, { regular: hash, temporary: hash }, "developer@transcriber.test");
});

beforeEach(async () => {
  sent.length = 0;
  await testDb.rateLimit.deleteMany();
});

afterAll(async () => {
  await testDb.$disconnect();
});

describe("limit on wrong passwords, per email", () => {
  it("5 wrong ones lock it, even with the right one next", async () => {
    await failTimes(5);
    expect(await enter(JOANA)).toEqual(LOCKED);
  });

  it("20 wrong passwords at the same time: only 5 get checked", async () => {
    const results = await Promise.all(Array.from({ length: 20 }, () => enter(JOANA, "errada-123")));
    expect(results.filter((r) => r.code === WRONG.code)).toHaveLength(5);
    expect(results.filter((r) => r.code === LOCKED.code)).toHaveLength(15);
  });

  it("the right one on the 5th attempt signs in and clears the count", async () => {
    await failTimes(4);
    expect((await enter(JOANA)).status).toBe(200);
    expect(await loginRows()).toBe(0);
    await failTimes(4);
    expect((await enter(JOANA)).status).toBe(200);
  });

  it("insisting during the lock does not extend it: 15 minutes after the 1st error it accepts again", async () => {
    const now = new Date("2026-12-23T10:00:00Z").getTime();
    const take = (at: number) => takeLoginAttempt(testDb, JOANA, at);
    for (let i = 0; i < 5; i++) expect(await take(now + i * 60_000)).toBe(true);
    expect(await take(now + LOGIN_WINDOW_MS - 1)).toBe(false);
    expect(await take(now + LOGIN_WINDOW_MS)).toBe(true);
  });

  it("upper case in the email gives no new attempts", async () => {
    await failTimes(3);
    await failTimes(2, JOANA.toUpperCase());
    expect(await enter(JOANA)).toEqual(LOCKED);
  });

  it("an email without an account locks the same way, and one person's does not affect another's", async () => {
    await failTimes(5, at("ninguem"));
    expect(await enter(at("ninguem"), "errada-123")).toEqual(LOCKED);
    expect((await enter(JOANA)).status).toBe(200);
  });

  it("a deactivated account with the right password always shows the reason, even the 6th time", async () => {
    for (let i = 0; i < 6; i++) {
      expect(await enter(at("luis.pires"))).toEqual({ status: 403, code: "ACCOUNT_DISABLED" });
    }
  });

  it("a suspended company with the right password always shows the reason, even the 6th time", async () => {
    const paulo = `${OTHER_COMPANY.admin.email}@${OTHER_COMPANY.domain}`;
    const member = await testDb.member.findFirstOrThrow({ where: { user: { email: paulo } } });
    await testDb.company.update({
      where: { id: member.companyId },
      data: { status: "SUSPENDED" },
    });
    for (let i = 0; i < 6; i++) {
      expect(await enter(paulo)).toEqual({ status: 403, code: "COMPANY_SUSPENDED" });
    }
  });

  it("what is not an email is rejected and not stored", async () => {
    for (const email of ["sem-arroba", "", 123, null, `${"a".repeat(5000)}@exemplo.test`]) {
      expect((await enter(email)).status).toBe(400);
    }
    expect(await loginRows()).toBe(0);
  });

  it("a malformed request does not clear the count", async () => {
    await failTimes(3);
    for (const body of [{ email: JOANA }, { email: JOANA, password: 123 }]) {
      expect((await post("/sign-in/email", body)).status).toBe(400);
    }
    expect(await enter(JOANA)).toEqual(LOCKED);
  });

  it("if clearing fails, the accepted sign-in continues and the short password is flagged", async () => {
    const short = "Curta-2026"; // 10 characters, from before the 12-character rule
    const { id } = await testDb.user.findUniqueOrThrow({ where: { email: at("sofia.rocha") } });
    await testDb.account.updateMany({
      where: { userId: id },
      data: { password: await hashPassword(short) },
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const clear = vi
      .spyOn(testDb.rateLimit, "deleteMany")
      .mockImplementationOnce((() => Promise.reject(new Error("base em baixo"))) as never);
    expect((await enter(at("sofia.rocha"), short)).status).toBe(200);
    expect(clear).toHaveBeenCalledOnce();
    clear.mockRestore();
    log.mockRestore();
    const sofia = await testDb.user.findUniqueOrThrow({ where: { id } });
    expect(sofia.mustChangePassword).toBe(true);
  });

  it("a new password by email removes the lock", async () => {
    const tiago = at("tiago.moreira");
    await failTimes(5, tiago);
    await post("/request-password-reset", { email: tiago, redirectTo: "/pt/repor-password" });
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    const token = /reset-password\/([^?\s]+)/.exec(sent[0]!.text)![1];
    const newPassword = `${PASSWORD}-2`;
    expect((await post("/reset-password", { token, newPassword })).status).toBe(200);
    expect((await enter(tiago, newPassword)).status).toBe(200);
  });
});
