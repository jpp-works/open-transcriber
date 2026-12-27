import { hashPassword } from "better-auth/crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { EMAIL_DOMAIN } from "@/prisma/seed/example-company";
import { writeSeed } from "@/prisma/seed/write";
import { resetTestDb, testDb } from "@/tests/integration/db";

// The code limit wired into sign-in, through direct requests (/api/auth/*). The screens go through
// the same places in Better Auth and are in tests/e2e/code-limit.spec.ts.

const ORIGIN = "http://localhost:3300";
const PASSWORD = "Exemplo-2026-codigo";
const { sent } = vi.hoisted(() => {
  process.env.BETTER_AUTH_URL = "http://localhost:3300";
  process.env.BETTER_AUTH_SECRET = "segredo-so-dos-testes-0123456789abcdef";
  process.env.BETTER_AUTH_TRUSTED_ORIGINS = "http://localhost:3300";
  // Every request comes from the same IP: only the per-person limit remains.
  process.env.AUTH_IP_RATE_LIMIT = "off";
  process.env.PWNED_PASSWORDS_MODE = "simulated";
  return { sent: [] as { to: string; subject: string; text: string }[] };
});
vi.mock("@/server/data/db", async () => {
  const { testDb } = await import("@/tests/integration/db");
  return { prisma: testDb };
});
vi.mock("@/server/email/send", () => ({
  sendEmail: async (email: { to: string; subject: string; text: string }) => {
    sent.push(email);
  },
}));

const { auth } = await import("./better-auth");
const { CODE_ATTEMPTS_WINDOW_MS } = await import("./code-attempts");

const at = (name: string) => `${name}@${EMAIL_DOMAIN}`;
const idOf = async (email: string) =>
  (await testDb.user.findUniqueOrThrow({ where: { email } })).id;
const emailsTo = (email: string) => sent.filter((e) => e.to === email);
const lastCode = (email: string) => emailsTo(email).at(-1)!.subject.slice(0, 6);
const wrong = (code: string) => (code === "000000" ? "111111" : "000000");

/** A browser: keeps the cookies between requests. */
function browser() {
  const jar = new Map<string, string>();
  const post = async (path: string, body: object = {}) => {
    const response = await auth.handler(
      new Request(`${ORIGIN}/api/auth${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: ORIGIN,
          cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "),
        },
        body: JSON.stringify(body),
      }),
    );
    for (const line of response.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)!;
      if (value === "" || /max-age=0/i.test(line)) jar.delete(name!);
      else jar.set(name!, value!);
    }
    const text = await response.text();
    const code = text ? (JSON.parse(text) as { code?: string } | null)?.code : undefined;
    return { status: response.status, code };
  };
  return {
    jar,
    post,
    password: (email: string, password = PASSWORD) => post("/sign-in/email", { email, password }),
    send: () => post("/two-factor/send-otp"),
    verify: (code: string) => post("/two-factor/verify-otp", { code }),
  };
}

async function enter(email: string) {
  const b = browser();
  await b.password(email);
  await b.send();
  expect((await b.verify(lastCode(email))).status).toBe(200);
  return b;
}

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

describe("code limit wired into sign-in", () => {
  it("5 wrong codes lock it, even with the right one next", async () => {
    const email = at("joana.faria");
    const b = browser();
    await b.password(email);
    await b.send();
    const code = lastCode(email);
    for (let i = 0; i < 5; i++) {
      expect(await b.verify(wrong(code))).toEqual({ status: 401, code: "INVALID_CODE" });
    }
    expect(await b.verify(code)).toEqual(LOCKED);
  });

  it("requesting another code or signing in again does not reset the attempts", async () => {
    const email = at("joana.faria");
    const first = browser();
    await first.password(email);
    await first.send();
    for (let i = 0; i < 3; i++) await first.verify(wrong(lastCode(email)));
    await first.send();
    await first.verify(wrong(lastCode(email)));

    const second = browser();
    expect((await second.password(email)).status).toBe(200);
    expect((await second.send()).status).toBe(200);
    expect((await second.verify(wrong(lastCode(email)))).code).toBe("INVALID_CODE");
    expect(await second.verify(lastCode(email))).toEqual(LOCKED);
  });

  it("after 5 errors no other code is sent", async () => {
    const email = at("joana.faria");
    const b = browser();
    await b.password(email);
    await b.send();
    for (let i = 0; i < 5; i++) await b.verify(wrong(lastCode(email)));
    expect(await b.send()).toEqual(LOCKED);
    expect(emailsTo(email)).toHaveLength(1);
  });

  it("the 5th send in 10 minutes is rejected and no email goes out", async () => {
    const email = at("joana.faria");
    const b = browser();
    await b.password(email);
    for (let i = 0; i < 4; i++) expect((await b.send()).status).toBe(200);
    expect((await b.send()).status).toBe(429);
    expect(emailsTo(email)).toHaveLength(4);
    // The last code sent still works.
    expect((await b.verify(lastCode(email))).status).toBe(200);
  });

  it("20 attempts at the same time, from several sign-ins: only 5 get checked", async () => {
    const email = at("joana.faria");
    const browsers = await Promise.all(
      Array.from({ length: 4 }, async () => {
        const b = browser();
        await b.password(email);
        await b.send();
        return b;
      }),
    );
    const results = await Promise.all(
      browsers.flatMap((b) => Array.from({ length: 5 }, () => b.verify("abcdef"))),
    );
    expect(results.filter((r) => r.code !== "LOGIN_LOCKED")).toHaveLength(5);
  });

  it("the right code clears both counts", async () => {
    const email = at("joana.faria");
    const b = browser();
    await b.password(email);
    await b.send();
    await b.verify(wrong(lastCode(email)));
    expect((await b.verify(lastCode(email))).status).toBe(200);
    expect(await testDb.rateLimit.count({ where: { key: { startsWith: "code-" } } })).toBe(0);
  });

  it("if clearing fails, the accepted sign-in continues", async () => {
    const email = at("joana.faria");
    const b = browser();
    await b.password(email);
    await b.send();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const clear = vi
      .spyOn(testDb.rateLimit, "deleteMany")
      .mockImplementationOnce((() => Promise.reject(new Error("base em baixo"))) as never);
    expect((await b.verify(lastCode(email))).status).toBe(200);
    expect(clear).toHaveBeenCalledOnce();
    clear.mockRestore();
    log.mockRestore();
    expect(await testDb.rateLimit.count({ where: { key: { startsWith: "code-" } } })).toBe(2);
  });

  it("with an open session the limit is the same", async () => {
    const email = at("joana.faria");
    const b = await enter(email);
    await b.send();
    const code = lastCode(email);
    for (let i = 0; i < 5; i++) await b.verify(wrong(code));
    expect(await b.verify(code)).toEqual(LOCKED);
    expect(await b.send()).toEqual(LOCKED);
  });

  it("with one's own session and another person's pending sign-in, both count", async () => {
    const mine = await enter(at("rui.almeida"));
    const other = browser();
    await other.password(at("joana.faria"));
    for (const [name, value] of other.jar) if (!mine.jar.has(name)) mine.jar.set(name, value);
    await mine.verify("abcdef");
    const keys = (await testDb.rateLimit.findMany()).map((r) => r.key);
    expect(keys).toContain(`code-attempt:${await idOf(at("rui.almeida"))}`);
    expect(keys).toContain(`code-attempt:${await idOf(at("joana.faria"))}`);
  });

  it("without having passed the password it is rejected and counts for nobody", async () => {
    const b = browser();
    const refused = { status: 401, code: "INVALID_TWO_FACTOR_COOKIE" };
    expect(await b.verify("123456")).toEqual(refused);
    expect(await b.send()).toEqual(refused);
    expect((await b.password(at("joana.faria"), "errada-123")).status).toBe(401);
    expect(await b.verify("123456")).toEqual(refused);
    expect(await testDb.rateLimit.count({ where: { key: { startsWith: "code-" } } })).toBe(0);
  });

  it("new password by email: removes the lock and cancels the pending sign-in made with the old one", async () => {
    const email = at("tiago.moreira");
    // A trusted computer: it is not lost.
    const trusted = browser();
    await trusted.password(email);
    await trusted.send();
    await trusted.post("/two-factor/verify-otp", { code: lastCode(email), trustDevice: true });

    const old = browser();
    await old.password(email);
    await old.send();
    for (let i = 0; i < 5; i++) await old.verify(wrong(lastCode(email)));
    expect(await old.send()).toEqual(LOCKED);

    await old.post("/request-password-reset", { email, redirectTo: "/pt/repor-password" });
    const token = /reset-password\/([^?\s]+)/.exec(emailsTo(email).at(-1)!.text)![1];
    const changed = await browser().post("/reset-password", {
      token,
      newPassword: `${PASSWORD}-2`,
    });
    expect(changed.status).toBe(200);

    expect((await old.send()).code).toBe("INVALID_TWO_FACTOR_COOKIE");
    const id = await idOf(email);
    expect(
      await testDb.verification.count({
        where: { value: id, identifier: { startsWith: "trust-device-" } },
      }),
    ).toBe(1);

    const fresh = browser();
    await fresh.password(email, `${PASSWORD}-2`);
    expect((await fresh.send()).status).toBe(200);
    expect((await fresh.verify(lastCode(email))).status).toBe(200);
  });

  it("the lock window does not exceed the longest window of the per-IP limits", () => {
    // Better Auth deletes older rows than that from the table: the lock would end early.
    const rules = Object.values(auth.options.rateLimit.customRules);
    const longest = Math.max(...rules.map((rule) => rule.window)) * 1000;
    expect(longest).toBeGreaterThanOrEqual(CODE_ATTEMPTS_WINDOW_MS);
  });
});
