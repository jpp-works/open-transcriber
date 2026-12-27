import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EMAIL_DOMAIN } from "@/prisma/seed/example-company";
import { writeSeed } from "@/prisma/seed/write";
import { resetTestDb, testDb } from "@/tests/integration/db";
import { markShortPassword, mustChangeBecauseShort, SHORT_PASSWORD_ACTION } from "./short-password";

const at = (name: string) => `${name}@${EMAIL_DOMAIN}`;
const user = (email: string) => testDb.user.findUniqueOrThrow({ where: { email } });

beforeAll(async () => {
  await resetTestDb();
  await writeSeed(testDb, { regular: "x", temporary: "y" }, "developer@transcriber.test");
}, 120_000);

afterAll(async () => {
  await testDb.$disconnect();
});

describe("password from before the 12-character rule", () => {
  it("signing in with 11 characters flags the account and is logged", async () => {
    expect(await markShortPassword(testDb, at("joana.faria"), "Abcdefgh123")).toBe(true);
    const joana = await user(at("joana.faria"));
    expect(joana.mustChangePassword).toBe(true);
    const log = await testDb.auditLog.findFirstOrThrow({
      where: { entityId: joana.id, action: SHORT_PASSWORD_ACTION },
    });
    expect(log.companyId).not.toBeNull();
    expect(JSON.stringify(log)).not.toContain("Abcdefgh123");
    expect(await mustChangeBecauseShort(testDb, joana.id)).toBe(true);
  });

  it("signing in with 12 characters changes nothing", async () => {
    expect(await markShortPassword(testDb, at("rui.almeida"), "Abcdefgh1234")).toBe(false);
    const rui = await user(at("rui.almeida"));
    expect(rui.mustChangePassword).toBe(false);
    expect(await mustChangeBecauseShort(testDb, rui.id)).toBe(false);
  });

  it("the email is matched without case or spaces", async () => {
    expect(await markShortPassword(testDb, ` ${at("Marta.Silva").toUpperCase()} `, "curta")).toBe(
      true,
    );
    expect((await user(at("marta.silva"))).mustChangePassword).toBe(true);
  });

  it("an account already flagged is not logged again", async () => {
    const joana = await user(at("joana.faria"));
    expect(await markShortPassword(testDb, at("joana.faria"), "Abcdefgh123")).toBe(false);
    expect(
      await testDb.auditLog.count({ where: { entityId: joana.id, action: SHORT_PASSWORD_ACTION } }),
    ).toBe(1);
  });

  it("after choosing the new password, it no longer counts as short", async () => {
    const joana = await user(at("joana.faria"));
    await testDb.auditLog.create({
      data: {
        actorUserId: joana.id,
        entityType: "User",
        entityId: joana.id,
        action: "password.changed",
        at: new Date(Date.now() + 1000),
      },
    });
    expect(await mustChangeBecauseShort(testDb, joana.id)).toBe(false);
  });

  it("first access with the temporary password does not count as short", async () => {
    const ines = await user(at("ines.carvalho"));
    expect(ines.mustChangePassword).toBe(true);
    expect(await mustChangeBecauseShort(testDb, ines.id)).toBe(false);
  });
});
