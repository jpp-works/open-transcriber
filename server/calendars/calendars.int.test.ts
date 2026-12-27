import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { EMAIL_DOMAIN } from "@/prisma/seed/example-company";
import { writeSeed } from "@/prisma/seed/write";
import { SimulatedRecallClient } from "@/server/integrations/recall/simulated";
import type { RecallWebhook } from "@/server/integrations/recall/types";
import { resetTestDb, testDb } from "@/tests/integration/db";

// Calendars with the simulated Recall.ai (Calendar V2): connect, sync, a single assistant per
// meeting in the company, time changes, deleted events, cancel and send by hand, assistant account
// (invitations), disconnect and isolation between companies.

vi.mock("@/server/data/db", async () => {
  const { testDb } = await import("@/tests/integration/db");
  return { prisma: testDb };
});
const sync = await import("./sync");
const { connectCalendar, disconnectCalendar } = await import("./connect");
const { handleRecallEvent } = await import("@/server/meetings/lifecycle");

// Monday, 16 Nov 2026, 07:00 in Lisbon: the whole week is still ahead.
const NOW = new Date("2026-11-16T07:00:00Z");
const now = () => NOW;
const recall: SimulatedRecallClient = new SimulatedRecallClient({
  deliver: async (webhook: RecallWebhook) => {
    if (webhook.event.startsWith("calendar.")) await sync.handleCalendarWebhook(webhook, deps);
    else await handleRecallEvent(webhook, { db: testDb, recall, now });
  },
  autoplay: false,
  now,
});
const deps = { db: testDb, calendar: recall, now };

let companyId: string;
let otherId: string;
const member = new Map<string, string>();

const connect = (key: string | null, company = companyId, by = key ?? "rui.almeida") =>
  connectCalendar(deps, {
    companyId: company,
    memberId: key ? member.get(key)! : null,
    connectedById: member.get(by)!,
    platform: "MICROSOFT",
    refreshToken: "x",
    clientId: "x",
    clientSecret: "x",
    email: key ? `${key}@${EMAIL_DOMAIN}` : `assistente@${EMAIL_DOMAIN}`,
  });

const meetingsOf = (company = companyId) =>
  testDb.meeting.findMany({ where: { companyId: company }, orderBy: { startAt: "asc" } });
const eventRow = (calendarId: string, title: string) =>
  testDb.calendarEvent.findFirstOrThrow({
    where: { calendarId, title },
    orderBy: { startAt: "asc" },
  });

beforeAll(async () => {
  await resetTestDb();
  ({ exampleId: companyId, otherId } = await writeSeed(
    testDb,
    { regular: "x", temporary: "y" },
    "d@x.test",
  ));
  for (const m of await testDb.member.findMany({ include: { user: true } })) {
    member.set(m.user.email.split("@")[0]!, m.id);
  }
  member.set("paulo", (await testDb.member.findFirstOrThrow({ where: { companyId: otherId } })).id);
}, 120_000);

afterAll(async () => {
  await testDb.$disconnect();
});

describe("a person's calendar", () => {
  it("connects, copies the events and schedules the assistant for those with a link (join automatically)", async () => {
    const joana = await connect("joana.faria");
    expect(joana).toMatchObject({ status: "CONNECTED", email: `joana.faria@${EMAIL_DOMAIN}` });
    // 12 events per week, two weeks; lunch has no link.
    expect(await testDb.calendarEvent.count({ where: { calendarId: joana.id } })).toBe(24);
    const meetings = await meetingsOf();
    expect(meetings).toHaveLength(22);
    expect(meetings[0]).toMatchObject({
      title: "Daily — Projeto Aurora",
      status: "SCHEDULED",
      source: "CALENDAR",
      sentById: member.get("joana.faria"),
      startAt: new Date("2026-11-16T09:00:00Z"),
      endAt: new Date("2026-11-16T09:15:00Z"),
      platform: "TEAMS",
    });
    expect(await testDb.meetingBot.count({ where: { companyId } })).toBe(22);
    const lunch = await eventRow(joana.id, "Almoço de equipa");
    expect(lunch.meetingId).toBeNull();
  });

  it("the same event in another calendar of the company creates no other meeting or assistant", async () => {
    const marta = await connect("marta.silva");
    expect(await testDb.calendarEvent.count({ where: { calendarId: marta.id } })).toBe(24);
    expect(await meetingsOf()).toHaveLength(22);
    expect(await testDb.meetingBot.count({ where: { companyId } })).toBe(22);
    const daily = await eventRow(marta.id, "Daily — Projeto Aurora");
    const joanaDaily = await testDb.calendarEvent.findFirstOrThrow({
      where: {
        title: "Daily — Projeto Aurora",
        startAt: daily.startAt,
        calendar: { memberId: member.get("joana.faria") },
      },
    });
    expect(daily.meetingId).toBe(joanaDaily.meetingId);
  });

  it("the scheduled assistant joins on time: the meeting moves to the waiting room", async () => {
    const meeting = (await meetingsOf())[0]!;
    const bot = await testDb.meetingBot.findFirstOrThrow({ where: { meetingId: meeting.id } });
    await recall.joinNow(bot.recallBotId);
    expect((await testDb.meeting.findUniqueOrThrow({ where: { id: meeting.id } })).status).toBe(
      "WAITING_ROOM",
    );
  });

  it("cancelling the assistant removes it from every calendar and it does not come back by itself; sending puts it back", async () => {
    const joana = await testDb.calendarConnection.findFirstOrThrow({
      where: { memberId: member.get("joana.faria") },
    });
    const event = await testDb.calendarEvent.findFirstOrThrow({
      where: { calendarId: joana.id, title: "Ponto de situação semanal" },
      orderBy: { startAt: "asc" },
    });
    const meetingId = event.meetingId!;
    await sync.cancelMeetingBot(deps, meetingId);
    expect(await testDb.meeting.findUnique({ where: { id: meetingId } })).toBeNull();
    const copies = await testDb.calendarEvent.findMany({
      where: { startAt: event.startAt, title: event.title },
    });
    expect(copies.map((c) => [c.botCancelled, c.meetingId])).toEqual([
      [true, null],
      [true, null],
    ]);
    // Another sync does not put it back.
    await sync.reconcileCompany(deps, companyId);
    expect(
      await testDb.meeting.count({
        where: { companyId, title: event.title, startAt: event.startAt },
      }),
    ).toBe(0);
    // "Send assistant" schedules it again.
    expect(await sync.sendBotToEvent(deps, event.id)).toBe("scheduled");
    expect(
      await testDb.meeting.count({
        where: { companyId, title: event.title, startAt: event.startAt },
      }),
    ).toBe(1);
  });

  it("event that changes time: the assistant moves to the new time", async () => {
    const tiago = await connect("tiago.moreira");
    const event = await eventRow(tiago.id, "Retrospetiva da equipa");
    const later = new Date(event.startAt.getTime() + 60 * 60_000);
    await recall.changeEvent(event.recallEventId, {
      start: later,
      end: new Date(event.endAt.getTime() + 60 * 60_000),
    });
    await sync.syncEvents(
      deps,
      await testDb.calendarConnection.findUniqueOrThrow({ where: { id: tiago.id } }),
    );
    const moved = await testDb.calendarEvent.findUniqueOrThrow({
      where: { id: event.id },
      include: { meeting: true },
    });
    expect(moved.meeting?.startAt).toEqual(later);
    expect(moved.meeting?.status).toBe("SCHEDULED");
  });
});

describe("auto-join turned off", () => {
  it("events stay without an assistant until someone sends it", async () => {
    await testDb.companySettings.upsert({
      where: { companyId: otherId },
      create: { companyId: otherId, autoJoin: false },
      update: { autoJoin: false },
    });
    const paulo = await connect("paulo", otherId, "paulo");
    expect(await testDb.calendarEvent.count({ where: { calendarId: paulo.id } })).toBe(24);
    expect(await meetingsOf(otherId)).toHaveLength(0);
    const event = await eventRow(paulo.id, "Apresentação ao cliente Sul");
    await sync.sendBotToEvent(deps, event.id);
    const meetings = await meetingsOf(otherId);
    expect(meetings).toHaveLength(1);
    // Isolation: the same event in the other company has its own meeting and assistant.
    const same = await testDb.meeting.findFirstOrThrow({
      where: { companyId, title: "Apresentação ao cliente Sul", startAt: event.startAt },
      include: { bots: true },
    });
    const theirs = await testDb.meetingBot.findFirstOrThrow({
      where: { meetingId: meetings[0]!.id },
    });
    expect(same.bots[0]!.recallBotId).not.toBe(theirs.recallBotId);
  });
});

describe("assistant account (invites)", () => {
  it("invited meetings always have an assistant and are sent by the admin who connected it", async () => {
    const account = await connect(null, otherId, "paulo");
    expect(account.memberId).toBeNull();
    const invite = await eventRow(account.id, "Chamada com fornecedor");
    const meeting = await testDb.meeting.findUniqueOrThrow({ where: { id: invite.meetingId! } });
    expect(meeting).toMatchObject({
      source: "INVITE",
      sentById: member.get("paulo"),
      status: "SCHEDULED",
    });
  });

  it("deleted event: the scheduled meeting disappears", async () => {
    const account = await testDb.calendarConnection.findFirstOrThrow({
      where: { companyId: otherId, memberId: null },
    });
    const invite = await eventRow(account.id, "Chamada com fornecedor");
    await recall.changeEvent(invite.recallEventId, { isDeleted: true });
    await sync.syncEvents(deps, account);
    expect(await testDb.meeting.findUnique({ where: { id: invite.meetingId! } })).toBeNull();
  });
});

describe("disconnect", () => {
  it("meetings scheduled only from that calendar go; those that started stay", async () => {
    const tiago = await testDb.calendarConnection.findFirstOrThrow({
      where: { memberId: member.get("tiago.moreira") },
    });
    const before = await meetingsOf();
    await disconnectCalendar(deps, tiago.id);
    expect(
      (await testDb.calendarConnection.findUniqueOrThrow({ where: { id: tiago.id } })).status,
    ).toBe("DISCONNECTED");
    // The rescheduled retrospective only existed in Tiago's calendar.
    const after = await meetingsOf();
    expect(after.length).toBe(before.length - 1);
    // One already in the waiting room never goes.
    expect(after.some((m) => m.status === "WAITING_ROOM")).toBe(true);
  });

  it("calendar.update with the calendar disconnected on the provider's side", async () => {
    const marta = await testDb.calendarConnection.findFirstOrThrow({
      where: { memberId: member.get("marta.silva") },
    });
    await recall.deleteCalendar(marta.recallCalendarId);
    expect(
      await sync.handleCalendarWebhook(
        { event: "calendar.update", data: { calendar_id: marta.recallCalendarId } },
        deps,
      ),
    ).toBe("handled");
    expect(
      (await testDb.calendarConnection.findUniqueOrThrow({ where: { id: marta.id } })).status,
    ).toBe("DISCONNECTED");
    expect(
      await sync.handleCalendarWebhook(
        { event: "calendar.update", data: { calendar_id: "de-outro-ambiente" } },
        deps,
      ),
    ).toBe("unknownCalendar");
  });
});
