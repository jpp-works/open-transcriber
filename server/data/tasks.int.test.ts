import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { writeSeed } from "@/prisma/seed/write";
import { resetTestDb, testDb } from "@/tests/integration/db";

// Task board: views (My tasks, Assigned by me, Team), filters, who changes what, changing status
// and "New task" outside a meeting.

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
vi.mock("@/server/notifications/email-warning", () => ({ warnByEmail: () => {} }));

const { loadTaskBoard, taskViews } = await import("./tasks");
const { saveBoardTaskAction, setTaskStatusAction } = await import("@/server/actions/tasks");
const { scopeToCompany } = await import("./scoped");

let companyId: string;
const member = new Map<string, string>();
const project = new Map<string, string>();

const ctxOf = (key: string, role: "USER" | "PM" | "ADMIN", managed: string[] = []) => {
  const ctx = {
    kind: "member",
    role,
    memberId: member.get(key)!,
    userId: `u-${key}`,
    companyId,
    managedProjectIds: new Set(managed.map((c) => project.get(c)!)),
  };
  mocks.ctx = ctx;
  return ctx as never;
};
const board = (ctx: never, filters: Partial<Parameters<typeof loadTaskBoard>[2]> = {}) =>
  loadTaskBoard(scopeToCompany(testDb, companyId), ctx, {
    view: "mine",
    q: "",
    project: null,
    person: null,
    ...filters,
  });
const input = (fields: Record<string, string>) => ({
  taskId: "",
  text: "Tarefa",
  ownerId: member.get("joana.faria")!,
  dueDate: "",
  notes: "",
  status: "TODO",
  projectId: "",
  ...fields,
});

beforeAll(async () => {
  await resetTestDb();
  ({ exampleId: companyId } = await writeSeed(
    testDb,
    { regular: "x", temporary: "y" },
    "d@x.test",
  ));
  for (const m of await testDb.member.findMany({ where: { companyId }, include: { user: true } })) {
    member.set(m.user.email.split("@")[0]!, m.id);
  }
  for (const p of await testDb.project.findMany({ where: { companyId } }))
    project.set(p.code, p.id);
  await testDb.task.deleteMany({ where: { companyId } });
}, 120_000);

afterAll(async () => {
  await testDb.$disconnect();
});

describe("task board", () => {
  it("a user only has My tasks and creates only for themselves; the PM assigns and sees the Team of their projects", async () => {
    expect(taskViews(ctxOf("joana.faria", "USER"))).toEqual(["mine"]);
    expect(
      await saveBoardTaskAction(
        input({
          text: "Rever orçamento",
          dueDate: "2026-11-20",
          projectId: project.get("2026-014")!,
        }),
      ),
    ).toMatchObject({ ok: true });
    expect(await saveBoardTaskAction(input({ ownerId: member.get("tiago.moreira")! }))).toEqual({
      ok: false,
      error: "ownerNotAllowed",
    });

    ctxOf("marta.silva", "PM", ["2026-014"]);
    expect(
      await saveBoardTaskAction(
        input({
          text: "Preparar kick-off",
          ownerId: member.get("tiago.moreira")!,
          projectId: project.get("2026-014")!,
        }),
      ),
    ).toMatchObject({ ok: true });
    expect(
      await saveBoardTaskAction(
        input({
          text: "Fora do meu projeto",
          ownerId: member.get("tiago.moreira")!,
          projectId: project.get("2026-021")!,
        }),
      ),
    ).toMatchObject({ ok: true });

    const marta = ctxOf("marta.silva", "PM", ["2026-014"]);
    expect((await board(marta, { view: "byMe" })).map((t) => t.text).sort()).toEqual([
      "Fora do meu projeto",
      "Preparar kick-off",
    ]);
    const team = await board(marta, { view: "team" });
    expect(team.map((t) => t.text).sort()).toEqual(["Preparar kick-off", "Rever orçamento"]);
    expect(team.every((t) => t.canUpdate)).toBe(true);
    // Filters: person, project and text.
    expect(
      (await board(marta, { view: "team", person: member.get("tiago.moreira")! })).map(
        (t) => t.text,
      ),
    ).toEqual(["Preparar kick-off"]);
    expect(await board(marta, { view: "team", project: "none" })).toEqual([]);
    expect((await board(marta, { view: "team", q: "orçam" })).map((t) => t.text)).toEqual([
      "Rever orçamento",
    ]);

    // A user cannot request the Team view: they get My tasks.
    const joana = ctxOf("joana.faria", "USER");
    expect((await board(joana, { view: "team" })).map((t) => t.text)).toEqual(["Rever orçamento"]);
  });

  it("changing status: the owner, the project's PM and the admin; others cannot", async () => {
    const task = await testDb.task.findFirstOrThrow({ where: { text: "Preparar kick-off" } });
    ctxOf("joana.faria", "USER");
    expect(await setTaskStatusAction(task.id, "DOING")).toEqual({ ok: false, error: "forbidden" });
    ctxOf("tiago.moreira", "USER");
    expect(await setTaskStatusAction(task.id, "DOING")).toEqual({ ok: true, id: task.id });
    ctxOf("marta.silva", "PM", ["2026-014"]);
    expect(await setTaskStatusAction(task.id, "DONE")).toEqual({ ok: true, id: task.id });
    expect((await testDb.task.findUniqueOrThrow({ where: { id: task.id } })).doneAt).not.toBeNull();
    expect(await setTaskStatusAction(task.id, "SIDEWAYS")).toEqual({
      ok: false,
      error: "invalidInput",
    });
  });

  it("editing in the panel: status and project (only outside meetings); a user cannot pass tasks to others", async () => {
    const task = await testDb.task.findFirstOrThrow({ where: { text: "Rever orçamento" } });
    ctxOf("joana.faria", "USER");
    expect(
      await saveBoardTaskAction(
        input({ taskId: task.id, text: "Rever orçamento", ownerId: member.get("tiago.moreira")! }),
      ),
    ).toEqual({ ok: false, error: "ownerNotAllowed" });
    expect(
      await saveBoardTaskAction(
        input({
          taskId: task.id,
          text: "Rever orçamento final",
          status: "DOING",
          projectId: project.get("2026-021")!,
        }),
      ),
    ).toMatchObject({ ok: true });
    expect(await testDb.task.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({
      text: "Rever orçamento final",
      status: "DOING",
      projectId: project.get("2026-021"),
      dueDate: null,
    });
  });
});
