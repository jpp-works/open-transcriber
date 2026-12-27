import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { EMAIL_DOMAIN } from "@/prisma/seed/example-company";
import { writeSeed } from "@/prisma/seed/write";
import { SimulatedRecallClient } from "@/server/integrations/recall/simulated";
import type { RecallWebhook } from "@/server/integrations/recall/types";
import { resetTestDb, testDb } from "@/tests/integration/db";

// The project of a calendar meeting, chosen before it starts, is not lost: time changes, several
// calendars, cancelling and sending again, disconnecting and reconnecting.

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
// "Send assistant" (the action) with each test's simulated Recall.ai.
vi.mock("./runner", () => ({ calendarDeps: () => deps }));
const sync = await import("./sync");
const { connectCalendar, disconnectCalendar } = await import("./connect");
const { lockMeeting } = await import("./locks");
const { deleteCompanyOperations } = await import("@/server/jobs/delete-company");
const { setMeetingProjectAction } = await import("@/server/actions/share");
const { sendBotToEventAction } = await import("@/server/actions/calendars");

const NOW = new Date("2026-11-16T07:00:00Z");
const now = () => NOW;
const HOUR = 60 * 60_000;
const TITLE = "Retrospetiva da equipa";

let recall: SimulatedRecallClient;
let deps: { db: typeof testDb; calendar: SimulatedRecallClient; now: () => Date };
let companyId: string;
let otherId: string;
const member = new Map<string, string>();
const project = new Map<string, string>();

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
const choose = (meetingId: string, code: string) =>
  setMeetingProjectAction({ meetingId, projectId: code && project.get(code)! });
/** Changes the time in Recall.ai and syncs only that calendar, as the webhook does. */
async function move(connection: Connection, hours: number) {
  const event = await eventOf(connection);
  await recall.changeEvent(event.recallEventId, {
    start: new Date(event.startAt.getTime() + hours * HOUR),
    end: new Date(event.endAt.getTime() + hours * HOUR),
  });
  await sync.syncEvents(
    deps,
    await testDb.calendarConnection.findUniqueOrThrow({ where: { id: connection.id } }),
  );
}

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
  for (const p of await testDb.project.findMany({ where: { companyId } })) {
    project.set(p.code, p.id);
  }
  // The admin chooses any project: this tests the calendar, not the permissions.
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
  await testDb.calendarEvent.deleteMany();
  await testDb.calendarConnection.deleteMany();
  await testDb.meetingBot.deleteMany();
  await testDb.meeting.deleteMany();
  recall = new SimulatedRecallClient({
    deliver: async (webhook: RecallWebhook) => void webhook, // Each test syncs by hand.
    autoplay: false,
    now,
  });
  deps = { db: testDb, calendar: recall, now };
});

afterAll(async () => {
  await testDb.$disconnect();
});

describe("the same meeting in two calendars", () => {
  it("the project is stored on both events and follows the time change", async () => {
    const joana = await connect("joana.faria");
    const marta = await connect("marta.silva");
    const before = await eventOf(joana);
    expect((await eventOf(marta)).meetingId).toBe(before.meetingId);

    expect(await choose(before.meetingId!, "2026-021")).toEqual({ ok: true });
    for (const c of [joana, marta]) {
      expect((await eventOf(c)).projectId).toBe(project.get("2026-021"));
    }

    // Recall.ai notifies one calendar at a time.
    await move(joana, 1);
    const moved = await eventOf(joana);
    expect(moved.meetingId).not.toBe(before.meetingId);
    expect(moved.meeting?.projectId).toBe(project.get("2026-021"));
    await move(marta, 1);
    const other = await eventOf(marta);
    expect(other.meetingId).toBe(moved.meetingId);
    expect(other.projectId).toBe(project.get("2026-021"));
    expect(await testDb.meeting.findUnique({ where: { id: before.meetingId! } })).toBeNull();
  });

  it("a calendar connected later joins the meeting and gets its project", async () => {
    const joana = await connect("joana.faria");
    const { meetingId } = await eventOf(joana);
    await choose(meetingId!, "2026-014");
    const marta = await connect("marta.silva");
    expect(await eventOf(marta)).toMatchObject({
      meetingId,
      projectId: project.get("2026-014"),
    });
  });

  it("after cancelling, the last choice applies, if whoever sends again has access to the project", async () => {
    const joana = await connect("joana.faria");
    const marta = await connect("marta.silva");
    const first = await eventOf(joana);
    await choose(first.meetingId!, "2026-021");
    await sync.cancelMeetingBot(deps, first.meetingId!);

    // Joana is on the team of both projects.
    await sync.sendBotToEvent(deps, first.id);
    const second = await eventOf(joana);
    expect(second.meeting?.projectId).toBe(project.get("2026-021"));
    await choose(second.meetingId!, "2026-014");
    await sync.cancelMeetingBot(deps, second.meetingId!);

    // Marta is the PM of this one.
    await sync.sendBotToEvent(deps, (await eventOf(marta)).id);
    expect((await eventOf(marta)).meeting?.projectId).toBe(project.get("2026-014"));
  });

  it("after cancelling, whoever sends without access to the project gets no project", async () => {
    const joana = await connect("joana.faria");
    const marta = await connect("marta.silva");
    const first = await eventOf(joana);
    await choose(first.meetingId!, "2026-021");
    await sync.cancelMeetingBot(deps, first.meetingId!);

    // Marta is a PM, but not of this project, nor is she on its team.
    await sync.sendBotToEvent(deps, (await eventOf(marta)).id);
    const sent = await eventOf(marta);
    expect(sent.meeting).toMatchObject({ projectId: null, sentById: member.get("marta.silva") });
    expect(sent.projectId).toBeNull();
  });

  it("the time changes first in the calendar of someone without access: the project stays", async () => {
    const joana = await connect("joana.faria");
    const marta = await connect("marta.silva");
    await choose((await eventOf(joana)).meetingId!, "2026-021");
    await move(marta, 1);
    await move(joana, 1);
    const after = await eventOf(joana);
    expect(after.meeting?.projectId).toBe(project.get("2026-021"));
    expect((await eventOf(marta)).meetingId).toBe(after.meetingId);
  });
});

describe("one calendar", () => {
  it('"no project" also stays when the time changes', async () => {
    const joana = await connect("joana.faria");
    const { id, meetingId } = await eventOf(joana);
    await choose(meetingId!, "2026-014");
    expect(await choose(meetingId!, "")).toEqual({ ok: true });
    // Even with an old value on the event, the meeting's applies.
    await testDb.calendarEvent.update({
      where: { id },
      data: { projectId: project.get("2026-014") },
    });
    await move(joana, 1);
    const moved = await eventOf(joana);
    expect(moved.meetingId).not.toBe(meetingId);
    expect([moved.projectId, moved.meeting?.projectId]).toEqual([null, null]);
  });

  it("meetings scheduled before this version (project only on the meeting) do not lose it", async () => {
    const joana = await connect("joana.faria");
    const legacy = async () => {
      const event = await eventOf(joana);
      await testDb.meeting.update({
        where: { id: event.meetingId! },
        data: { projectId: project.get("2026-014") },
      });
      await testDb.calendarEvent.update({ where: { id: event.id }, data: { projectId: null } });
      return event;
    };
    await legacy();
    await move(joana, 1);
    expect((await eventOf(joana)).meeting?.projectId).toBe(project.get("2026-014"));

    const event = await legacy();
    await sync.cancelMeetingBot(deps, event.meetingId!);
    await sync.sendBotToEvent(deps, event.id);
    expect((await eventOf(joana)).meeting?.projectId).toBe(project.get("2026-014"));
  });

  it("the link leaves the event and returns: the project stays", async () => {
    const joana = await connect("joana.faria");
    const event = await eventOf(joana);
    await choose(event.meetingId!, "2026-014");
    const without = await testDb.calendarEvent.update({
      where: { id: event.id },
      data: { meetingUrl: null },
    });
    expect(await sync.reconcileEvent(deps, joana, without)).toBe("none");
    expect((await eventOf(joana)).meetingId).toBeNull();
    const back = await testDb.calendarEvent.update({
      where: { id: event.id },
      data: { meetingUrl: event.meetingUrl },
    });
    expect(await sync.reconcileEvent(deps, joana, back)).toBe("scheduled");
    expect((await eventOf(joana)).meeting?.projectId).toBe(project.get("2026-014"));
  });

  it("the link changes: the project stays, as with a time change", async () => {
    const marta = await connect("marta.silva");
    const event = await eventOf(marta);
    // Chosen by the admin: Marta has no access to this project.
    await choose(event.meetingId!, "2026-021");
    const changed = await testDb.calendarEvent.update({
      where: { id: event.id },
      data: { meetingUrl: "https://zoom.us/j/99887766" },
    });
    expect(await sync.reconcileEvent(deps, marta, changed)).toBe("scheduled");
    const after = await eventOf(marta);
    expect(after.meetingId).not.toBe(event.meetingId);
    expect(after.meeting?.projectId).toBe(project.get("2026-021"));
  });

  it("disconnecting and reconnecting the calendar does not lose the project", async () => {
    const joana = await connect("joana.faria");
    const event = await eventOf(joana);
    await choose(event.meetingId!, "2026-021");
    await disconnectCalendar(deps, joana.id);
    expect(await testDb.meeting.findUnique({ where: { id: event.meetingId! } })).toBeNull();

    const again = await eventOf(await connect("joana.faria"));
    expect(again.recallEventId).not.toBe(event.recallEventId);
    expect(again.meeting?.projectId).toBe(project.get("2026-021"));
  });

  it("the project does not pass to the event of someone else who connects the calendar later", async () => {
    const joana = await connect("joana.faria");
    await choose((await eventOf(joana)).meetingId!, "2026-021");
    await disconnectCalendar(deps, joana.id);
    const tiago = await eventOf(await connect("tiago.moreira"));
    expect([tiago.projectId, tiago.meeting!.projectId]).toEqual([null, null]);
  });

  it("each occurrence has its own project (the others in the series do not change)", async () => {
    const joana = await connect("joana.faria");
    const daily = { calendarId: joana.id, title: "Daily — Projeto Aurora" };
    const first = await testDb.calendarEvent.findFirstOrThrow({
      where: daily,
      orderBy: { startAt: "asc" },
    });
    await choose(first.meetingId!, "2026-014");
    expect(
      await testDb.calendarEvent.count({ where: { ...daily, projectId: { not: null } } }),
    ).toBe(1);
  });
});

/** The activity log of a meeting created with another one's project. */
const inherited = (meetingId: string | null) =>
  testDb.auditLog.findMany({
    where: { entityId: meetingId!, action: "meeting.projectInherited" },
    select: { companyId: true, actorUserId: true, after: true },
  });

describe("log of the inherited project", () => {
  it("the time changes: says which meeting it came from, and that one has who chose it", async () => {
    const joana = await connect("joana.faria");
    const first = await eventOf(joana);
    await choose(first.meetingId!, "2026-021");
    // Choosing is not inheriting.
    expect(await inherited(first.meetingId)).toEqual([]);
    await move(joana, 1);
    const second = await eventOf(joana);
    const from = (fromMeetingId: string | null) => ({
      companyId,
      actorUserId: null, // It was the sync.
      after: { projectId: project.get("2026-021"), eventId: first.id, fromMeetingId },
    });
    expect(await inherited(second.meetingId)).toEqual([from(first.meetingId)]);
    await move(joana, 1);
    expect(await inherited((await eventOf(joana)).meetingId)).toEqual([from(second.meetingId)]);

    // The first meeting is gone, but its log stays.
    expect(await testDb.meeting.findUnique({ where: { id: first.meetingId! } })).toBeNull();
    expect(
      await testDb.auditLog.findFirst({
        where: { entityId: first.meetingId!, action: "meeting.project" },
        select: { actorUserId: true, after: true },
      }),
    ).toEqual({ actorUserId: "user-rui", after: { projectId: project.get("2026-021") } });
  });

  it("in two calendars, a single record", async () => {
    const joana = await connect("joana.faria");
    const marta = await connect("marta.silva");
    await choose((await eventOf(joana)).meetingId!, "2026-021");
    await move(joana, 1);
    await move(marta, 1);
    expect(await inherited((await eventOf(marta)).meetingId)).toHaveLength(1);
  });

  it("cancel and send again: also says who pressed the button", async () => {
    const joana = await connect("joana.faria");
    const first = await eventOf(joana);
    await choose(first.meetingId!, "2026-014");
    await sync.cancelMeetingBot(deps, first.meetingId!);
    expect(await sendBotToEventAction(first.id)).toEqual({ ok: true });
    expect(await inherited((await eventOf(joana)).meetingId)).toMatchObject([
      { actorUserId: "user-rui", after: { fromMeetingId: first.meetingId } },
    ]);
  });

  it("a calendar that joined later also knows which meeting it came from", async () => {
    const joana = await connect("joana.faria");
    const { meetingId } = await eventOf(joana);
    await choose(meetingId!, "2026-014");
    const marta = await connect("marta.silva");
    // Joining the meeting is not inheriting.
    expect(await inherited(meetingId)).toEqual([]);
    await sync.cancelMeetingBot(deps, meetingId!);
    await sync.sendBotToEvent(deps, (await eventOf(marta)).id);
    expect(await inherited((await eventOf(marta)).meetingId)).toMatchObject([
      { after: { fromMeetingId: meetingId } },
    ]);
  });

  it("the last choice applies, also in the calendar of someone who did not make it", async () => {
    const joana = await connect("joana.faria");
    const marta = await connect("marta.silva");
    const first = await eventOf(joana);
    await choose(first.meetingId!, "2026-021");
    await sync.cancelMeetingBot(deps, first.meetingId!);
    await sync.sendBotToEvent(deps, first.id);
    // Marta's event is loose, and still comes from the first meeting.
    const second = await eventOf(joana);
    await choose(second.meetingId!, "2026-014");
    await sync.cancelMeetingBot(deps, second.meetingId!);
    await sync.sendBotToEvent(deps, (await eventOf(marta)).id);
    expect(await inherited((await eventOf(marta)).meetingId)).toMatchObject([
      { after: { projectId: project.get("2026-014"), fromMeetingId: second.meetingId } },
    ]);
  });

  it("the link leaves and returns, the link changes, and the calendar is reconnected: the thread is not lost", async () => {
    const joana = await connect("joana.faria");
    const { id, meetingId: first, meetingUrl } = await eventOf(joana);
    await choose(first!, "2026-014");
    const setUrl = async (url: string | null) =>
      sync.reconcileEvent(
        deps,
        joana,
        await testDb.calendarEvent.update({ where: { id }, data: { meetingUrl: url } }),
      );
    await setUrl(null);
    await setUrl(meetingUrl);
    const second = (await eventOf(joana)).meetingId;
    expect(await inherited(second)).toMatchObject([{ after: { fromMeetingId: first } }]);

    await setUrl("https://zoom.us/j/99887766");
    const third = (await eventOf(joana)).meetingId;
    expect(await inherited(third)).toMatchObject([{ after: { fromMeetingId: second } }]);

    await setUrl(meetingUrl);
    const fourth = (await eventOf(joana)).meetingId;
    await disconnectCalendar(deps, joana.id);
    const again = await eventOf(await connect("joana.faria"));
    expect(again.id).not.toBe(id);
    expect(await inherited(again.meetingId)).toMatchObject([{ after: { fromMeetingId: fourth } }]);
  });

  it("the event is deleted and created again at the same time", async () => {
    const joana = await connect("joana.faria");
    const before = await eventOf(joana);
    await choose(before.meetingId!, "2026-014");
    await recall.changeEvent(before.recallEventId, { isDeleted: true });
    await sync.syncEvents(deps, joana);
    // The same event returns with another identifier.
    await testDb.calendarEvent.update({
      where: { id: before.id },
      data: { recallEventId: "apagado" },
    });
    await recall.changeEvent(before.recallEventId, { isDeleted: false });
    await sync.syncEvents(deps, joana);
    const again = await testDb.calendarEvent.findUniqueOrThrow({
      where: { recallEventId: before.recallEventId },
    });
    expect(await inherited(again.meetingId)).toMatchObject([
      { after: { fromMeetingId: before.meetingId } },
    ]);
  });

  it("without a project, or without access to it, there is nothing to log", async () => {
    const joana = await connect("joana.faria");
    const marta = await connect("marta.silva");
    await move(joana, 1);
    expect(await inherited((await eventOf(joana)).meetingId)).toEqual([]);
    await move(marta, 1);
    const { meetingId } = await eventOf(joana);
    await choose(meetingId!, "2026-021");
    await sync.cancelMeetingBot(deps, meetingId!);
    // Marta has no access to this project.
    await sync.sendBotToEvent(deps, (await eventOf(marta)).id);
    expect(await inherited((await eventOf(marta)).meetingId)).toEqual([]);
  });

  it("events from before this version: logs that it inherited, without knowing from where", async () => {
    const joana = await connect("joana.faria");
    const { id, meetingId } = await eventOf(joana);
    await choose(meetingId!, "2026-014");
    await sync.cancelMeetingBot(deps, meetingId!);
    await testDb.calendarEvent.update({ where: { id }, data: { fromMeetingId: null } });
    await sync.sendBotToEvent(deps, id);
    expect(await inherited((await eventOf(joana)).meetingId)).toMatchObject([
      { after: { projectId: project.get("2026-014"), fromMeetingId: null } },
    ]);
  });
});

describe("safety", () => {
  it("choosing at the same time as the time changes: either it lands on the new meeting, or there is an error", async () => {
    const joana = await connect("joana.faria");
    const results: boolean[] = [];
    for (let i = 0; i < 12; i++) {
      const code = i % 2 ? "2026-014" : "2026-021";
      const { meetingId } = await eventOf(joana);
      const [result] = await Promise.all([choose(meetingId!, code), move(joana, i % 2 ? -1 : 1)]);
      const after = await eventOf(joana);
      expect(after.projectId).toBe(after.meeting!.projectId);
      if (result.ok) expect(after.meeting!.projectId).toBe(project.get(code));
      else expect(result).toEqual({ ok: false, error: "notFound" });
      results.push(result.ok);
    }
    expect(results).toContain(true);
  });

  /**
   * Makes two operations compete for the same meeting in a fixed order: the test holds its lock,
   * waits for them to arrive one after the other and only then lets them through.
   */
  async function inOrder<A, B>(
    meetingId: string,
    first: () => Promise<A>,
    second: () => Promise<B>,
  ) {
    const waiting = (n: number) =>
      vi.waitFor(
        async () => {
          const [row] = await testDb.$queryRaw<{ n: number }[]>`
            select count(*)::int as n from pg_locks l
            join pg_stat_activity a on a.pid = l.pid
            where l.locktype = 'advisory' and not l.granted and a.datname = current_database()`;
          expect(row!.n).toBe(n);
        },
        { timeout: 8_000, interval: 25 },
      );
    let running!: [Promise<A>, Promise<B>];
    await testDb.$transaction(
      async (tx) => {
        await lockMeeting(tx, meetingId);
        const a = first();
        await waiting(1);
        const b = second();
        await waiting(2);
        running = [a, b];
      },
      { timeout: 20_000 },
    );
    return Promise.all(running);
  }

  it("the time changes and, at the same instant, someone chooses: whoever comes first wins, with no losses", async () => {
    const joana = await connect("joana.faria");
    // The choice first: the new meeting is created with it.
    const before = (await eventOf(joana)).meetingId!;
    const [chosen] = await inOrder(
      before,
      () => choose(before, "2026-021"),
      () => move(joana, 1),
    );
    expect(chosen).toEqual({ ok: true });
    const moved = await eventOf(joana);
    expect(moved.meetingId).not.toBe(before);
    expect(moved.meeting!.projectId).toBe(project.get("2026-021"));

    // The change first: the meeting no longer exists, and whoever chose finds out.
    const [, late] = await inOrder(
      moved.meetingId!,
      () => move(joana, 1),
      () => choose(moved.meetingId!, "2026-014"),
    );
    expect(late).toEqual({ ok: false, error: "notFound" });
    expect((await eventOf(joana)).meeting!.projectId).toBe(project.get("2026-021"));
  });

  it("the same meeting deleted in two calendars at the same time: it goes, without deadlocks", async () => {
    const pair = [await connect("joana.faria"), await connect("marta.silva")];
    for (const c of pair) {
      for (const event of recall.eventsOf(c.recallCalendarId)) {
        await recall.changeEvent(event.id, { isDeleted: true });
      }
    }
    await Promise.all(pair.map((c) => sync.syncEvents(deps, c)));
    expect(await testDb.calendarEvent.count({ where: { meetingId: { not: null } } })).toBe(0);
    expect(await testDb.meeting.count()).toBe(0);
  });

  it("the database rejects an event with another company's project", async () => {
    const foreign = await testDb.project.create({
      data: { companyId: otherId, code: "X-9", name: "De outra empresa" },
    });
    const event = await eventOf(await connect("joana.faria"));
    await expect(
      testDb.calendarEvent.update({ where: { id: event.id }, data: { projectId: foreign.id } }),
    ).rejects.toThrow();
  });

  // Stays last: deletes the company.
  it("a company with projects chosen in the Calendar is deleted completely", async () => {
    const { meetingId } = await eventOf(await connect("joana.faria"));
    await choose(meetingId!, "2026-014");
    await testDb.$transaction(await deleteCompanyOperations(testDb, companyId));
    expect(await testDb.company.findUnique({ where: { id: companyId } })).toBeNull();
  });
});
