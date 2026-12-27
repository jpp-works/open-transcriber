import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { EMAIL_DOMAIN } from "@/prisma/seed/example-company";
import { writeSeed } from "@/prisma/seed/write";
import type { OutgoingEmail } from "@/server/email/send";
import { resetTestDb, testDb } from "@/tests/integration/db";

// Email notice of notifications: anyone with unread notifications and emails turned on gets a short
// email, at most one every 15 minutes, in their language.

vi.mock("@/server/data/db", async () => {
  const { testDb } = await import("@/tests/integration/db");
  return { prisma: testDb };
});
const { sendNotificationWarnings, THROTTLE_MS } = await import("./email-warning");

const sent: OutgoingEmail[] = [];
let clock = new Date("2026-11-13T10:00:00Z").getTime();
const deps = {
  db: testDb,
  send: async (email: OutgoingEmail) => {
    sent.push(email);
  },
  now: () => new Date(clock),
};

const ids = new Map<string, string>();
let companyId: string;

beforeAll(async () => {
  await resetTestDb();
  ({ exampleId: companyId } = await writeSeed(
    testDb,
    { regular: "x", temporary: "y" },
    "d@x.test",
  ));
  for (const m of await testDb.member.findMany({ include: { user: true } })) {
    ids.set(m.user.email.split("@")[0]!, m.id);
  }
  await testDb.notification.deleteMany({});
  await testDb.member.updateMany({ data: { lastNotificationEmailAt: null } });
}, 120_000);

afterAll(async () => {
  await testDb.$disconnect();
});

const notify = (key: string) =>
  testDb.notification.create({
    data: {
      companyId,
      recipientId: ids.get(key)!,
      type: "SUMMARY_READY",
      entityType: "Meeting",
      entityId: "m",
      data: { meeting: "Reunião" },
    },
  });

describe("email notice of notifications", () => {
  it("says how many are unread, with the link, and at most one every 15 minutes", async () => {
    await notify("marta.silva");
    await notify("marta.silva");
    expect(await sendNotificationWarnings([ids.get("marta.silva")!], deps)).toEqual([
      ids.get("marta.silva"),
    ]);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      kind: "notifications",
      to: `marta.silva@${EMAIL_DOMAIN}`,
      subject: "Tem notificações novas no transcriber",
    });
    expect(sent[0]!.text).toContain("Tem 2 notificações por ler no transcriber.");
    expect(sent[0]!.text).toContain("/pt/agenda");

    // Another notification right after: no other email goes out (nor is it kept for later).
    await notify("marta.silva");
    clock += 5 * 60_000;
    expect(await sendNotificationWarnings([ids.get("marta.silva")!], deps)).toEqual([]);
    clock += THROTTLE_MS;
    expect(await sendNotificationWarnings([ids.get("marta.silva")!], deps)).toHaveLength(1);
    expect(sent[1]!.text).toContain("Tem 3 notificações por ler");
  });

  it("does not send to those who turned emails off, to inactive people or with nothing unread", async () => {
    await testDb.member.update({
      where: { id: ids.get("sofia.rocha")! },
      data: { notificationEmails: false },
    });
    await notify("sofia.rocha");
    await notify("luis.pires");
    const before = sent.length;
    expect(
      await sendNotificationWarnings(
        [ids.get("sofia.rocha")!, ids.get("luis.pires")!, ids.get("tiago.moreira")!],
        deps,
      ),
    ).toEqual([]);
    expect(sent.length).toBe(before);
  });

  it("in the person's language", async () => {
    await testDb.user.updateMany({
      where: { email: `joana.faria@${EMAIL_DOMAIN}` },
      data: { locale: "en" },
    });
    await notify("joana.faria");
    await sendNotificationWarnings([ids.get("joana.faria")!], deps);
    expect(sent.at(-1)).toMatchObject({ subject: "You have new notifications on transcriber" });
    expect(sent.at(-1)!.text).toContain("/en/calendar");
  });
});
