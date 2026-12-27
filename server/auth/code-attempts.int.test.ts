import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { resetTestDb, testDb } from "@/tests/integration/db";
import {
  clearCodeLimits,
  CODE_ATTEMPTS_WINDOW_MS,
  CODE_SENDS_WINDOW_MS,
  isCodeLocked,
  takeCodeAttempt,
  takeCodeSend,
} from "./code-attempts";

const NOW = new Date("2026-12-23T10:00:00Z").getTime();
const MINUTE = 60_000;
const attempt = (now = NOW, user = "ana") => takeCodeAttempt(testDb, user, now);
const send = (now = NOW, user = "ana") => takeCodeSend(testDb, user, now);

async function times(n: number, run: () => Promise<boolean>) {
  const results: boolean[] = [];
  for (let i = 0; i < n; i++) results.push(await run());
  return results;
}

beforeEach(async () => {
  await resetTestDb();
});

afterAll(async () => {
  await testDb.$disconnect();
});

describe("sign-in code limit, per person", () => {
  it("accepts 5 attempts and rejects the 6th", async () => {
    expect(await times(6, attempt)).toEqual([true, true, true, true, true, false]);
  });

  it("20 attempts at the same time: only 5 get through", async () => {
    const results = await Promise.all(Array.from({ length: 20 }, () => attempt()));
    expect(results.filter(Boolean)).toHaveLength(5);
  });

  it("locks right on the 5th attempt, and checking the lock does not count", async () => {
    await times(4, attempt);
    expect(await isCodeLocked(testDb, "ana", NOW)).toBe(false);
    expect(await isCodeLocked(testDb, "ana", NOW)).toBe(false);
    expect(await attempt()).toBe(true);
    expect(await isCodeLocked(testDb, "ana", NOW)).toBe(true);
  });

  it("insisting during the lock does not extend it: after 15 minutes it accepts again", async () => {
    await times(5, attempt);
    expect(await attempt(NOW + 14 * MINUTE)).toBe(false);
    expect(await attempt(NOW + CODE_ATTEMPTS_WINDOW_MS - 1)).toBe(false);
    expect(await isCodeLocked(testDb, "ana", NOW + CODE_ATTEMPTS_WINDOW_MS)).toBe(false);
    expect(await times(6, () => attempt(NOW + CODE_ATTEMPTS_WINDOW_MS))).toEqual([
      true,
      true,
      true,
      true,
      true,
      false,
    ]);
  });

  it("accepts 4 sends in 10 minutes and rejects the 5th", async () => {
    expect(await times(5, send)).toEqual([true, true, true, true, false]);
    expect(await send(NOW + CODE_SENDS_WINDOW_MS)).toBe(true);
  });

  it("one person's lock does not affect another", async () => {
    await times(6, attempt);
    await times(5, send);
    expect(await attempt(NOW, "rui")).toBe(true);
    expect(await send(NOW, "rui")).toBe(true);
  });

  it("clearing resets both counts, for that person only", async () => {
    await times(6, attempt);
    await times(5, send);
    await times(5, () => attempt(NOW, "rui"));
    await clearCodeLimits(testDb, "ana");
    expect(await attempt()).toBe(true);
    expect(await send()).toBe(true);
    expect(await isCodeLocked(testDb, "rui", NOW)).toBe(true);
  });
});
