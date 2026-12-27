import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { resetTestDb, testDb } from "@/tests/integration/db";
import { checkStepUpCode, issueStepUpCode, STEP_UP_TTL_MS, type StepUpAction } from "./step-up";

const now = new Date("2026-11-08T10:00:00Z");
const check = (code: string, action: StepUpAction = "suspend", company = "c1", at = now) =>
  checkStepUpCode(testDb, "dev", action, company, code, at);

beforeEach(async () => {
  await resetTestDb();
});

afterAll(async () => {
  await testDb.$disconnect();
});

describe("emailed code before suspending, reactivating or closing", () => {
  it("6 digits; the right one works only once", async () => {
    const code = await issueStepUpCode(testDb, "dev", "suspend", "c1", now);
    expect(code).toMatch(/^\d{6}$/);
    expect(await check(code)).toBe("ok");
    expect(await check(code)).toBe("noCode");
  });

  it("does not store the code in clear text", async () => {
    const code = await issueStepUpCode(testDb, "dev", "suspend", "c1", now);
    const rows = await testDb.verification.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0].value).not.toContain(code);
  });

  it("a new code cancels the previous one", async () => {
    const first = await issueStepUpCode(testDb, "dev", "suspend", "c1", now);
    const second = await issueStepUpCode(testDb, "dev", "suspend", "c1", now);
    if (first !== second) expect(await check(first)).toBe("wrongCode");
    expect(await check(second)).toBe("ok");
  });

  it("only works for the action and company it was requested for", async () => {
    const code = await issueStepUpCode(testDb, "dev", "suspend", "c1", now);
    expect(await check(code, "close")).toBe("noCode");
    expect(await check(code, "suspend", "c2")).toBe("noCode");
    expect(await check(code)).toBe("ok");
  });

  it("expires after 10 minutes", async () => {
    const code = await issueStepUpCode(testDb, "dev", "suspend", "c1", now);
    const later = new Date(now.getTime() + STEP_UP_TTL_MS);
    expect(await check(code, "suspend", "c1", later)).toBe("noCode");
  });

  it("5 wrong attempts and the code stops working", async () => {
    const code = await issueStepUpCode(testDb, "dev", "suspend", "c1", now);
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 4; i++) expect(await check(wrong)).toBe("wrongCode");
    expect(await check(wrong)).toBe("tooManyAttempts");
    expect(await check(code)).toBe("tooManyAttempts");
  });
});
