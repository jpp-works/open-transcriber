import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { EMAIL_DOMAIN } from "@/prisma/seed/example-company";
import { writeSeed } from "@/prisma/seed/write";
import { SimulatedRecallClient } from "@/server/integrations/recall/simulated";
import { RecallError, type RecallWebhook } from "@/server/integrations/recall/types";
import { resetTestDb, testDb } from "@/tests/integration/db";

// A calendar meeting whose assistant has already failed is never deleted, even if "Try again"
// scheduled it once more. The repeated assistant is removed and the meeting goes back to Failed,
// with the reason of the last failure.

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
vi.mock("./runner", () => ({ calendarDeps: () => deps }));
const sync = await import("./sync");
const { connectCalendar, disconnectCalendar } = await import("./connect");
const { lockMeeting } = await import("./locks");
const { setRecallClientForTests } = await import("@/server/integrations/recall");
const { handleRecallEvent } = await import("@/server/meetings/lifecycle");
const { retryBotAction, removeBotAction } = await import("@/server/actions/meetings");
const { cancelScheduledBotAction } = await import("@/server/actions/calendars");
const { loadHistory } = await import("@/server/data/history");
const { loadAgendaWeek } = await import("@/server/data/agenda");
const { scopeToCompany } = await import("@/server/data/scoped");

const NOW = new Date("2026-11-16T07:00:00Z");
const now = () => NOW;
const HOUR = 60 * 60_000;
const TITLE = "Retrospetiva da equipa";

let recall: SimulatedRecallClient;
let deps: { db: typeof testDb; calendar: SimulatedRecallClient; now: () => Date };
let companyId: string;
let projectId: string;
const member = new Map<string, string>();

const connect = (key: string) =>
  connectCalendar(deps, {
    companyId,
    memberId: member.get(key)!,
    connectedById: member.get(key)!,
    platform: "MICROSOFT",
    refreshToken: "x",
    clientId: "x",
    clientSecret: "x",
    email: `${key}@${EMAIL_DOMAIN}`,
  });
type Connection = Awaited<ReturnType<typeof connect>>;

const eventOf = (connection: Connection) =>
  testDb.calendarEvent.findFirstOrThrow({
    where: { calendarId: connection.id, title: TITLE },
    orderBy: { startAt: "asc" },
    include: { meeting: true },
  });
const meetingOf = (id: string) =>
  testDb.meeting.findUnique({
    where: { id },
    include: { bots: { orderBy: { createdAt: "asc" } } },
  });
async function change(
  connection: Connection,
  what: { start?: Date; end?: Date; isDeleted?: boolean },
) {
  await recall.changeEvent((await eventOf(connection)).recallEventId, what);
  await sync.syncEvents(
    deps,
    await testDb.calendarConnection.findUniqueOrThrow({ where: { id: connection.id } }),
  );
}
async function move(connection: Connection, hours: number) {
  const event = await eventOf(connection);
  await change(connection, {
    start: new Date(event.startAt.getTime() + hours * HOUR),
    end: new Date(event.endAt.getTime() + hours * HOUR),
  });
}
async function changeLink(connection: Connection, meetingUrl: string | null) {
  const event = await testDb.calendarEvent.update({
    where: { id: (await eventOf(connection)).id },
    data: { meetingUrl },
  });
  return sync.reconcileEvent(deps, connection, event);
}

const fail = (recallBotId: string, subCode: string) =>
  handleRecallEvent(
    {
      event: "bot.call_ended",
      data: { data: { code: "call_ended", sub_code: subCode }, bot: { id: recallBotId } },
    },
    { db: testDb, recall, now },
  );
const lastBot = async (meetingId: string) => (await meetingOf(meetingId))!.bots.at(-1)!;

/** The assistant fails (nobody let it in) and someone presses "Try again". */
async function failAndRetry(meetingId: string, subCode = "timeout_exceeded_waiting_room") {
  await fail((await lastBot(meetingId)).recallBotId, subCode);
  expect((await meetingOf(meetingId))!.status).toBe("FAILED");
  expect(await retryBotAction({ meetingId })).toMatchObject({ ok: true });
  expect((await meetingOf(meetingId))!.status).toBe("SCHEDULED");
  return (await lastBot(meetingId)).recallBotId;
}

async function expectKept(meetingId: string, reason = "waitingRoom", bots = 2) {
  const meeting = await meetingOf(meetingId);
  expect(meeting).toMatchObject({ status: "FAILED", failureCode: reason });
  expect(meeting!.bots.map((b) => b.status)).toEqual(Array(bots).fill("FAILED"));
}

beforeAll(async () => {
  await resetTestDb();
  ({ exampleId: companyId } = await writeSeed(
    testDb,
    { regular: "x", temporary: "y" },
    "d@x.test",
  ));
  for (const m of await testDb.member.findMany({ include: { user: true } })) {
    member.set(m.user.email.split("@")[0]!, m.id);
  }
  projectId = (await testDb.project.findFirstOrThrow({ where: { companyId, code: "2026-021" } }))
    .id;
  mocks.ctx = {
    kind: "member",
    role: "ADMIN",
    memberId: member.get("rui.almeida"),
    userId: "user-rui",
    companyId,
    companyTimeZone: "Europe/Lisbon",
    name: "Rui Almeida",
    email: `rui.almeida@${EMAIL_DOMAIN}`,
    locale: "pt",
    managedProjectIds: new Set(),
  };
}, 120_000);

beforeEach(async () => {
  await testDb.notification.deleteMany();
  await testDb.calendarEvent.deleteMany();
  await testDb.calendarConnection.deleteMany();
  await testDb.meetingBot.deleteMany();
  await testDb.meeting.deleteMany();
  recall = new SimulatedRecallClient({
    deliver: async (webhook: RecallWebhook) => {
      // Calendars are synced by hand; the assistants' statuses arrive right away.
      if (!webhook.event.startsWith("calendar.")) {
        await handleRecallEvent(webhook, { db: testDb, recall, now });
      }
    },
    autoplay: false,
    now,
  });
  deps = { db: testDb, calendar: recall, now };
  setRecallClientForTests(recall);
});

afterAll(async () => {
  setRecallClientForTests(null);
  await testDb.$disconnect();
});

describe("the assistant failed, someone tried again and the calendar changes", () => {
  it("changes time: the old one stays as Failed and another is created, with an assistant and the same project", async () => {
    const joana = await connect("joana.faria");
    const { meetingId, startAt } = await eventOf(joana);
    await testDb.meeting.update({ where: { id: meetingId! }, data: { projectId } });
    const retry = await failAndRetry(meetingId!);
    const removed = vi.spyOn(recall, "deleteBot");

    await move(joana, 1);
    await expectKept(meetingId!);
    expect(removed).toHaveBeenCalledWith(retry);
    expect((await meetingOf(meetingId!))!.startAt).toEqual(startAt);
    const after = await eventOf(joana);
    expect(after.meetingId).not.toBe(meetingId);
    expect(after.meeting).toMatchObject({ status: "SCHEDULED", projectId });
    const bots = (await meetingOf(after.meetingId!))!.bots;
    expect(bots.map((b) => b.status)).toEqual(["SCHEDULED"]);
  });

  it("changes link: the old one stays as Failed and another is created", async () => {
    const joana = await connect("joana.faria");
    const { meetingId } = await eventOf(joana);
    await failAndRetry(meetingId!);
    expect(await changeLink(joana, "https://zoom.us/j/99887766")).toBe("scheduled");
    await expectKept(meetingId!);
    expect((await eventOf(joana)).meetingId).not.toBe(meetingId);
  });

  it("loses the link: the meeting stays as Failed", async () => {
    const joana = await connect("joana.faria");
    const { meetingId } = await eventOf(joana);
    await failAndRetry(meetingId!);
    expect(await changeLink(joana, null)).toBe("none");
    await expectKept(meetingId!);
  });

  it("the event is deleted: the meeting stays as Failed", async () => {
    const joana = await connect("joana.faria");
    const { meetingId } = await eventOf(joana);
    await failAndRetry(meetingId!);
    await change(joana, { isDeleted: true });
    await expectKept(meetingId!);
  });

  it("the event moves to a time already past: the meeting stays as Failed", async () => {
    const joana = await connect("joana.faria");
    const { meetingId } = await eventOf(joana);
    await failAndRetry(meetingId!);
    await change(joana, {
      start: new Date(NOW.getTime() - 2 * HOUR),
      end: new Date(NOW.getTime() - HOUR),
    });
    await expectKept(meetingId!);
  });

  it("the calendar is disconnected: the meeting stays as Failed; those that never failed go", async () => {
    const joana = await connect("joana.faria");
    const { meetingId } = await eventOf(joana);
    await failAndRetry(meetingId!);
    await disconnectCalendar(deps, joana.id);
    await expectKept(meetingId!);
    expect(await testDb.meeting.count({ where: { source: "CALENDAR", status: "SCHEDULED" } })).toBe(
      0,
    );
  });

  it("in two calendars: the repeated assistant only leaves when the last one changes", async () => {
    const joana = await connect("joana.faria");
    const marta = await connect("marta.silva");
    const { meetingId } = await eventOf(joana);
    const retry = await failAndRetry(meetingId!);
    await move(joana, 1);
    expect((await meetingOf(meetingId!))!.status).toBe("SCHEDULED");
    expect((await lastBot(meetingId!)).recallBotId).toBe(retry);
    await move(marta, 1);
    await expectKept(meetingId!);
    expect((await eventOf(marta)).meetingId).toBe((await eventOf(joana)).meetingId);
  });

  it("the time changes and changes back: the failure stays on the old meeting", async () => {
    const joana = await connect("joana.faria");
    const { meetingId } = await eventOf(joana);
    await failAndRetry(meetingId!);
    await move(joana, 1);
    await move(joana, -1);
    await expectKept(meetingId!);
    const after = await eventOf(joana);
    expect(after.meetingId).not.toBe(meetingId);
    expect(after.meeting?.status).toBe("SCHEDULED");
  });

  it("if Recall.ai returns the assistant that failed, it does not move to another meeting", async () => {
    const joana = await connect("joana.faria");
    const event = await eventOf(joana);
    const first = (await lastBot(event.meetingId!)).recallBotId;
    await failAndRetry(event.meetingId!);
    await move(joana, 1);
    const real = recall.scheduleBot.bind(recall);
    vi.spyOn(recall, "scheduleBot").mockImplementation(async (id, input) => ({
      ...(await real(id, input)),
      bots: [{ botId: first, deduplicationKey: input.deduplicationKey }],
    }));
    await move(joana, -1);
    await expectKept(event.meetingId!);
    expect((await eventOf(joana)).meetingId).toBe(event.meetingId);
  });

  /** As Recall.ai might do: the same key returns the assistant that already failed. */
  function returnFailedBot(first: string, key: string) {
    const real = recall.scheduleBot.bind(recall);
    return vi.spyOn(recall, "scheduleBot").mockImplementation(async (id, input) => {
      if (input.deduplicationKey !== key) return real(id, input);
      const event = recall
        .eventsOf(
          (
            await testDb.calendarEvent.findUniqueOrThrow({
              where: { recallEventId: id },
              include: { calendar: true },
            })
          ).calendar.recallCalendarId,
        )
        .find((e) => e.id === id)!;
      return { ...event, bots: [{ botId: first, deduplicationKey: key }] };
    });
  }

  it("if Recall.ai returns the one that failed, another is requested: the new meeting has an assistant", async () => {
    const joana = await connect("joana.faria");
    const marta = await connect("marta.silva");
    const { meetingId, startAt, meeting } = await eventOf(joana);
    const first = (await lastBot(meetingId!)).recallBotId;
    await failAndRetry(meetingId!);
    for (const c of [joana, marta]) await move(c, 1);
    returnFailedBot(first, sync.dedupKey(companyId, startAt, meeting!.meetingUrl));
    for (const c of [joana, marta]) await move(c, -1);
    await expectKept(meetingId!);
    const after = await eventOf(joana);
    expect(after.meetingId).not.toBe(meetingId);
    expect((await eventOf(marta)).meetingId).toBe(after.meetingId);
    const bots = (await meetingOf(after.meetingId!))!.bots;
    expect(bots.map((b) => b.status)).toEqual(["SCHEDULED"]);
  });

  it("someone tried again and another calendar brings the same meeting: no third assistant goes", async () => {
    const joana = await connect("joana.faria");
    const { meetingId, startAt, meeting } = await eventOf(joana);
    const first = (await lastBot(meetingId!)).recallBotId;
    const retry = await failAndRetry(meetingId!);
    await recall.startRecording(retry);
    returnFailedBot(first, sync.dedupKey(companyId, startAt, meeting!.meetingUrl));
    const marta = await connect("marta.silva");
    expect((await eventOf(marta)).meetingId).toBe(meetingId);
    const after = (await meetingOf(meetingId!))!;
    expect(after.status).toBe("RECORDING");
    expect(after.bots.map((b) => b.recallBotId)).toEqual([first, retry]);
  });

  it("Recall.ai cannot remove the assistant: the meeting stays and the other events carry on", async () => {
    const joana = await connect("joana.faria");
    const { meetingId } = await eventOf(joana);
    await failAndRetry(meetingId!);
    vi.spyOn(recall, "leaveCall").mockRejectedValue(new RecallError(500, "em baixo"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await move(joana, 1);
    log.mockRestore();
    expect(await meetingOf(meetingId!)).toMatchObject({ status: "SCHEDULED" });
    expect((await eventOf(joana)).meeting?.status).toBe("SCHEDULED");
  });

  it("a failure arriving at the instant the meeting was about to go is not lost", async () => {
    const joana = await connect("joana.faria");
    const { meetingId, id } = await eventOf(joana);
    const bot = (await lastBot(meetingId!)).recallBotId;
    // The failure is being stored (it has the turn) when the event loses its link.
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let locked!: () => void;
    const ready = new Promise<void>((resolve) => (locked = resolve));
    const holder = testDb.$transaction(
      async (tx) => {
        await lockMeeting(tx, meetingId!);
        locked();
        await held;
      },
      { timeout: 15_000 },
    );
    await ready;
    const waiting = () =>
      testDb.$queryRaw<{ n: number }[]>`
        select count(*)::int as n from pg_locks where locktype = 'advisory' and not granted`;
    const failing = fail(bot, "timeout_exceeded_waiting_room");
    await vi.waitFor(async () => expect((await waiting())[0]!.n).toBe(1), { timeout: 5000 });
    const losing = changeLink(joana, null);
    await vi.waitFor(async () => expect((await waiting())[0]!.n).toBe(2), { timeout: 5000 });
    release();
    await Promise.all([holder, failing, losing]);
    expect(await meetingOf(meetingId!)).toMatchObject({
      status: "FAILED",
      failureCode: "waitingRoom",
    });
    expect((await testDb.calendarEvent.findUniqueOrThrow({ where: { id } })).meetingId).toBeNull();
  });
});

describe("cancelling and removing after a failure", () => {
  it("Cancel assistant: also removes the repeated one and the meeting stays as Failed", async () => {
    const joana = await connect("joana.faria");
    const { meetingId } = await eventOf(joana);
    const retry = await failAndRetry(meetingId!);
    const removed = vi.spyOn(recall, "deleteBot");
    expect(await cancelScheduledBotAction(meetingId)).toEqual({ ok: true });
    expect(removed).toHaveBeenCalledWith(retry);
    await expectKept(meetingId!);
    expect(await eventOf(joana)).toMatchObject({ botCancelled: true, meetingId: null });
    // Whoever cancels knows what they did: only the notice of the real failure stays.
    expect(await testDb.notification.count({ where: { entityId: meetingId! } })).toBe(1);
  });

  it("Cancelling when the repeated one has just entered the waiting room: removes it too", async () => {
    const joana = await connect("joana.faria");
    const { meetingId } = await eventOf(joana);
    const retry = await failAndRetry(meetingId!);
    const real = recall.unscheduleBot.bind(recall);
    vi.spyOn(recall, "unscheduleBot").mockImplementation(async (id) => {
      await recall.advance(retry);
      return real(id);
    });
    expect(await cancelScheduledBotAction(meetingId)).toEqual({ ok: true });
    await expectKept(meetingId!);
  });

  it("Cancelling with Recall.ai down says it failed; the next time it removes it", async () => {
    const joana = await connect("joana.faria");
    const { meetingId } = await eventOf(joana);
    await failAndRetry(meetingId!);
    const leave = vi.spyOn(recall, "leaveCall").mockRejectedValue(new RecallError(500, "x"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await cancelScheduledBotAction(meetingId)).toEqual({ ok: false, error: "failed" });
    log.mockRestore();
    leave.mockRestore();
    expect(await cancelScheduledBotAction(meetingId)).toEqual({ ok: true });
    await expectKept(meetingId!);
  });

  it("cancel and send again: another meeting is created and the failed one stays", async () => {
    const joana = await connect("joana.faria");
    const { meetingId, id } = await eventOf(joana);
    await failAndRetry(meetingId!);
    await cancelScheduledBotAction(meetingId);
    expect(await sync.sendBotToEvent(deps, id)).toBe("scheduled");
    await expectKept(meetingId!);
    expect((await eventOf(joana)).meetingId).not.toBe(meetingId);
  });

  it("Removing after two failures: the last reason stays, without a new notice", async () => {
    const joana = await connect("joana.faria");
    const { meetingId } = await eventOf(joana);
    await failAndRetry(meetingId!);
    const last = await failAndRetry(meetingId!, "bot_kicked_from_waiting_room");
    // Already in the waiting room: the reason arrives later, by webhook.
    await recall.advance(last);
    expect((await meetingOf(meetingId!))!.status).toBe("WAITING_ROOM");
    expect(await removeBotAction({ meetingId })).toMatchObject({ ok: true });
    await expectKept(meetingId!, "rejected", 3);
    expect(await testDb.notification.count({ where: { entityId: meetingId! } })).toBe(2);
  });

  it("the failed meeting stays in the Calendar and in History; one removed without an earlier failure does not", async () => {
    const joana = await connect("joana.faria");
    const { meetingId } = await eventOf(joana);
    await failAndRetry(meetingId!);
    await cancelScheduledBotAction(meetingId);
    const other = await testDb.meeting.findFirstOrThrow({
      where: { source: "CALENDAR", status: "SCHEDULED" },
      orderBy: { startAt: "asc" },
    });
    await recall.advance((await lastBot(other.id)).recallBotId);
    await removeBotAction({ meetingId: other.id });
    expect((await meetingOf(other.id))!.failureCode).toBe("removed");

    const db = scopeToCompany(testDb, companyId);
    const ctx = mocks.ctx as Parameters<typeof loadAgendaWeek>[1];
    const agenda = await loadAgendaWeek(db, ctx, "2026-11-16", NOW);
    const shown = agenda.find((i) => i.meetingId === meetingId);
    expect(shown).toMatchObject({ state: "failed", canOpen: true, canCancel: false });
    expect(agenda.map((i) => i.meetingId)).not.toContain(other.id);
    const history = JSON.stringify(
      await loadHistory(db, ctx, { project: null, days: null, whose: "all" }, NOW),
    );
    expect(history).toContain(meetingId!);
    expect(history).not.toContain(other.id);
  });
});

describe("what does not change", () => {
  it("a scheduled meeting that never failed still goes when it changes time", async () => {
    const joana = await connect("joana.faria");
    const { meetingId } = await eventOf(joana);
    await move(joana, 1);
    expect(await meetingOf(meetingId!)).toBeNull();
    expect((await eventOf(joana)).meeting?.status).toBe("SCHEDULED");
  });
});
