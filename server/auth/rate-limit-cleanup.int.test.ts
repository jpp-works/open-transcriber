import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { authBrowser } from "@/tests/integration/auth-browser";
import { resetTestDb, testDb } from "@/tests/integration/db";

// With the per-IP limits on, as in production: Better Auth deletes old rows from the same table. It
// must not delete one of our counts that still applies.

vi.hoisted(() => {
  process.env.BETTER_AUTH_URL = "http://localhost:3300";
  process.env.BETTER_AUTH_SECRET = "segredo-so-dos-testes-0123456789abcdef";
  process.env.BETTER_AUTH_TRUSTED_ORIGINS = "http://localhost:3300";
  process.env.AUTH_IP_RATE_LIMIT = "on";
});
vi.mock("@/server/data/db", async () => {
  const { testDb } = await import("@/tests/integration/db");
  return { prisma: testDb };
});

const { auth } = await import("./better-auth");
const MINUTE = 60_000;

beforeAll(async () => {
  await resetTestDb();
});

afterAll(async () => {
  await testDb.$disconnect();
});

it("the table cleanup does not delete a count before the hour is up", async () => {
  const ago = (minutes: number) => BigInt(Date.now() - minutes * MINUTE);
  const browser = authBrowser(auth);
  await browser.post("/sign-out");
  // This path's per-IP count has expired: the next request does the cleanup.
  await testDb.rateLimit.updateMany({ data: { lastRequest: ago(30) } });
  await testDb.rateLimit.createMany({
    data: [
      { id: "ativa", key: "reset-request:ativa", count: 3, lastRequest: ago(58) },
      { id: "velha", key: "reset-request:velha", count: 3, lastRequest: ago(62) },
    ],
  });
  await browser.post("/sign-out");
  await vi.waitFor(async () => {
    expect(await testDb.rateLimit.findUnique({ where: { id: "velha" } })).toBeNull();
  });
  expect(await testDb.rateLimit.findUnique({ where: { id: "ativa" } })).not.toBeNull();
});
