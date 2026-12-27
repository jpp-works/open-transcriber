import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { writeSeed } from "@/prisma/seed/write";
import { resetTestDb, testDb } from "@/tests/integration/db";

// Meeting tasks and "Regenerate": who can do what, notifications and isolation.

const mocks = vi.hoisted(() => ({ ctx: null as unknown, scheduled: [] as string[] }));
vi.mock("@/server/auth/session", () => ({
  getCtx: async () => mocks.ctx,
  getActionCtx: async () => mocks.ctx,
}));
vi.mock("@/server/data/db", async () => {
  const { testDb } = await import("@/tests/integration/db");
  const { scopeToCompany } = await import("@/server/data/scoped");
  return { prisma: testDb, forCompany: (id: string) => scopeToCompany(testDb, id) };
});
vi.mock("@/server/meetings/summary-runner", () => ({
  scheduleSummary: (id: string) => mocks.scheduled.push(id),
}));

const { saveMeetingTaskAction, setTaskDoneAction } = await import("./tasks");
const { regenerateSummaryAction } = await import("./summary");
const { loadMeetingDetail } = await import("@/server/data/meeting-detail");
const { scopeToCompany } = await import("@/server/data/scoped");

let companyId: string;
let otherId: string;
let meetingId: string;
const member = new Map<string, string>();

function as(key: string, role: "USER" | "PM" | "ADMIN", company = companyId) {
  mocks.ctx = {
    kind: "member",
    role,
    memberId: member.get(key),
    userId: `user-${key}`,
    companyId: company,
    companyName: "Empresa",
    name: key,
    managedProjectIds: new Set(),
  };
}

const task = (fields: Record<string, string>) => ({
  meetingId,
  taskId: "",
  text: "Enviar a proposta revista",
  ownerId: member.get("joana.faria")!,
  dueDate: "",
  notes: "",
  ...fields,
});

beforeAll(async () => {
  await resetTestDb();
  ({ exampleId: companyId, otherId } = await writeSeed(
    testDb,
    { regular: "x", temporary: "y" },
    "dev@x.test",
  ));
  for (const m of await testDb.member.findMany({ include: { user: true } })) {
    member.set(m.user.email.split("@")[0]!, m.id);
  }
  // Joana sent the assistant; Tiago was not there.
  meetingId = (
    await testDb.meeting.create({
      data: {
        id: randomUUID(),
        companyId,
        title: "Revisão de proposta",
        platform: "TEAMS",
        meetingUrl: "https://teams.microsoft.com/l/meetup-join/tarefas",
        sentById: member.get("joana.faria")!,
        status: "READY",
        summaryState: "FAILED",
      },
    })
  ).id;
}, 120_000);

afterAll(async () => {
  await testDb.$disconnect();
});

describe("tasks in the meeting", () => {
  it("a user who was present creates only for themselves, without a notification", async () => {
    as("joana.faria", "USER");
    expect(await saveMeetingTaskAction(task({ ownerId: member.get("tiago.moreira")! }))).toEqual({
      ok: false,
      error: "ownerNotAllowed",
    });
    const created = await saveMeetingTaskAction(task({ dueDate: "2026-11-20", notes: " Nota " }));
    expect(created.ok).toBe(true);
    const saved = await testDb.task.findFirstOrThrow({ where: { meetingId } });
    expect(saved).toMatchObject({
      ownerId: member.get("joana.faria"),
      createdById: member.get("joana.faria"),
      notes: "Nota",
      status: "TODO",
    });
    expect(saved.dueDate?.toISOString().slice(0, 10)).toBe("2026-11-20");
    expect(await testDb.notification.count({ where: { entityId: saved.id } })).toBe(0);
  });

  it("anyone who was not there and is not an admin cannot create tasks in the meeting (or see it)", async () => {
    as("tiago.moreira", "USER");
    expect(await saveMeetingTaskAction(task({ ownerId: member.get("tiago.moreira")! }))).toEqual({
      ok: false,
      error: "notFound",
    });
    expect(
      await loadMeetingDetail(scopeToCompany(testDb, companyId), mocks.ctx as never, meetingId),
    ).toBeNull();
  });

  it("the admin assigns to someone else, who is notified; they mark it as done", async () => {
    as("rui.almeida", "ADMIN");
    const result = await saveMeetingTaskAction(
      task({ text: "Preparar orçamento", ownerId: member.get("tiago.moreira")! }),
    );
    expect(result.ok).toBe(true);
    const id = (result as { id: string }).id;
    const notification = await testDb.notification.findFirstOrThrow({
      where: { type: "TASK_ASSIGNED", entityId: id },
    });
    expect(notification).toMatchObject({
      recipientId: member.get("tiago.moreira"),
      entityType: "Task",
      entityId: id,
      data: { by: member.get("rui.almeida"), task: "Preparar orçamento" },
    });

    // Joana cannot change other people's tasks.
    as("joana.faria", "USER");
    expect(await setTaskDoneAction(id, true)).toEqual({ ok: false, error: "forbidden" });
    // The owner can.
    as("tiago.moreira", "USER");
    expect(await setTaskDoneAction(id, true)).toEqual({ ok: true, id });
    const done = await testDb.task.findUniqueOrThrow({ where: { id } });
    expect(done.status).toBe("DONE");
    expect(done.doneAt).not.toBeNull();
    expect(await setTaskDoneAction(id, false)).toEqual({ ok: true, id });
    expect((await testDb.task.findUniqueOrThrow({ where: { id } })).status).toBe("TODO");
  });

  it("another company cannot touch anything here", async () => {
    const paulo = (await testDb.member.findFirstOrThrow({ where: { companyId: otherId } })).id;
    member.set("paulo", paulo);
    as("paulo", "ADMIN", otherId);
    expect(await saveMeetingTaskAction(task({ ownerId: paulo }))).toEqual({
      ok: false,
      error: "notFound",
    });
    const any = await testDb.task.findFirstOrThrow({ where: { meetingId } });
    expect(await setTaskDoneAction(any.id, true)).toEqual({ ok: false, error: "notFound" });
    expect(await regenerateSummaryAction(meetingId)).toEqual({ ok: false, error: "notFound" });
  });
});

describe("generate the summary again", () => {
  it("only after failing, by whoever can edit the meeting", async () => {
    as("tiago.moreira", "USER");
    expect(await regenerateSummaryAction(meetingId)).toEqual({ ok: false, error: "notFound" });

    as("joana.faria", "USER");
    expect(await regenerateSummaryAction(meetingId)).toEqual({ ok: true });
    expect(mocks.scheduled).toEqual([meetingId]);
    expect(await testDb.meeting.findUniqueOrThrow({ where: { id: meetingId } })).toMatchObject({
      summaryState: "PENDING",
      summaryAttempts: 0,
    });
    // Already pending: nothing to do.
    expect(await regenerateSummaryAction(meetingId)).toEqual({ ok: false, error: "invalidState" });
  });
});
