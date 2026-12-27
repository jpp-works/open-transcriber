import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { EMAIL_DOMAIN } from "@/prisma/seed/example-company";
import { writeSeed } from "@/prisma/seed/write";
import type { OutgoingEmail } from "@/server/email/send";
import { resetTestDb, testDb } from "@/tests/integration/db";

// Edit the summary (versions), notes, restore, share with colleagues and by email, and choose the
// project. Who is notified, who sees what, and isolation between companies.

const mocks = vi.hoisted(() => ({
  ctx: null as unknown,
  emails: [] as OutgoingEmail[],
  warned: [] as string[][],
}));
vi.mock("@/server/auth/session", () => ({
  getCtx: async () => mocks.ctx,
  getActionCtx: async () => mocks.ctx,
}));
vi.mock("@/server/data/db", async () => {
  const { testDb } = await import("@/tests/integration/db");
  const { scopeToCompany } = await import("@/server/data/scoped");
  return { prisma: testDb, forCompany: (id: string) => scopeToCompany(testDb, id) };
});
vi.mock("@/server/email/send", () => ({
  sendEmail: async (email: OutgoingEmail) => {
    mocks.emails.push(email);
  },
}));
vi.mock("@/server/notifications/email-warning", () => ({
  warnByEmail: (ids: string[]) => mocks.warned.push([...ids]),
}));
vi.mock("@/server/meetings/summary-runner", () => ({ scheduleSummary: () => {} }));

const summary = await import("./summary");
const { shareMeetingAction, setMeetingProjectAction } = await import("./share");
const { saveMeetingTaskAction } = await import("./tasks");
const { loadMeetingDetail } = await import("@/server/data/meeting-detail");
const { scopeToCompany } = await import("@/server/data/scoped");

let companyId: string;
let otherId: string;
let meetingId: string;
const member = new Map<string, string>();
const project = new Map<string, string>();

function as(
  key: string,
  role: "USER" | "PM" | "ADMIN",
  company = companyId,
  managed: string[] = [],
) {
  mocks.ctx = {
    kind: "member",
    role,
    memberId: member.get(key),
    userId: `user-${key}`,
    companyId: company,
    companyName: "Empresa",
    companyTimeZone: "Europe/Lisbon",
    name: key === "joana.faria" ? "Joana Faria" : key,
    email: `${key}@${EMAIL_DOMAIN}`,
    locale: "pt",
    managedProjectIds: new Set(managed.map((code) => project.get(code)!)),
  };
}

// Reads with the session's company (like the page).
const detail = () =>
  loadMeetingDetail(
    scopeToCompany(testDb, (mocks.ctx as { companyId: string }).companyId),
    mocks.ctx as never,
    meetingId,
  );
const notified = (type: string) =>
  testDb.notification.findMany({ where: { entityId: meetingId, type: type as never } });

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
  for (const p of await testDb.project.findMany({ where: { companyId } })) {
    project.set(p.code, p.id);
  }
  // Meeting of the Aurora project (PM: Marta): Joana sent the assistant, Rui was there.
  meetingId = (
    await testDb.meeting.create({
      data: {
        id: randomUUID(),
        companyId,
        projectId: project.get("2026-014"),
        title: "Revisão de proposta",
        platform: "TEAMS",
        meetingUrl: "https://teams.microsoft.com/l/meetup-join/partilha",
        sentById: member.get("joana.faria")!,
        status: "READY",
        summaryState: "DONE",
        startAt: new Date("2026-11-09T14:00:00Z"),
      },
    })
  ).id;
  await testDb.meetingParticipant.create({
    data: {
      companyId,
      meetingId,
      name: "Rui Almeida",
      email: `rui.almeida@${EMAIL_DOMAIN}`,
      memberId: member.get("rui.almeida"),
    },
  });
  await testDb.transcriptSegment.create({
    data: {
      companyId,
      meetingId,
      position: 0,
      speaker: "Rui Almeida",
      startMs: 302_000,
      endMs: 305_000,
      text: "Separamos a formação.",
    },
  });
  await testDb.summaryVersion.create({
    data: {
      companyId,
      meetingId,
      number: 1,
      changes: [{ code: "aiGenerated" }],
      paragraphs: ["A equipa reviu a proposta."],
      decisions: [
        {
          text: "A formação passa a um orçamento separado.",
          speaker: "Rui Almeida",
          startMs: 302_000,
          origin: "AI",
          byId: null,
        },
      ],
    },
  });
  await testDb.task.create({
    data: {
      companyId,
      meetingId,
      text: "Enviar a proposta",
      ownerId: member.get("rui.almeida")!,
      projectId: project.get("2026-014"),
    },
  });
}, 120_000);

afterAll(async () => {
  await testDb.$disconnect();
});

describe("edit the summary", () => {
  it("creates version 2, mirrors the decisions and notifies those with access, except the editor", async () => {
    as("joana.faria", "USER");
    const result = await summary.saveSummaryEditAction({
      meetingId,
      baseNumber: 1,
      text: "A equipa reviu a proposta com o cliente.\n\nFicou por fechar o pagamento.",
      decisions: [
        { index: 0, text: "A formação passa a orçamento separado." },
        { index: null, text: "Próxima reunião a 17 de novembro." },
      ],
    });
    expect(result).toEqual({ ok: true, number: 2 });

    const v2 = await testDb.summaryVersion.findFirstOrThrow({ where: { meetingId, number: 2 } });
    expect(v2.authorId).toBe(member.get("joana.faria"));
    expect(v2.changes).toEqual([
      { code: "text" },
      { code: "decisionsChanged", count: 1 },
      { code: "decisionsAdded", count: 1 },
    ]);
    const decisions = await testDb.decision.findMany({
      where: { meetingId },
      orderBy: { position: "asc" },
    });
    expect(decisions.map((d) => [d.text, d.speaker, d.startMs, d.origin, d.byId])).toEqual([
      [
        "A formação passa a orçamento separado.",
        "Rui Almeida",
        302_000,
        "EDITED",
        member.get("joana.faria"),
      ],
      ["Próxima reunião a 17 de novembro.", null, null, "ADDED", member.get("joana.faria")],
    ]);

    // Attendees (Rui) and the project's PM (Marta); not Joana; not the other admins.
    const updates = await notified("SUMMARY_UPDATED");
    expect(updates.map((n) => n.recipientId).sort()).toEqual(
      [member.get("rui.almeida"), member.get("marta.silva")].sort(),
    );
    expect(updates[0]!.data).toMatchObject({
      by: member.get("joana.faria"),
      meeting: "Revisão de proposta",
    });
    expect(mocks.warned.at(-1)!.sort()).toEqual(
      [member.get("rui.almeida"), member.get("marta.silva")].sort(),
    );
  });

  it("rejects if there was another version meanwhile, and when nothing changed", async () => {
    as("rui.almeida", "ADMIN");
    expect(
      await summary.saveSummaryEditAction({
        meetingId,
        baseNumber: 1,
        text: "Outro.",
        decisions: [],
      }),
    ).toEqual({ ok: false, error: "conflict" });
    const v = await detail();
    expect(
      await summary.saveSummaryEditAction({
        meetingId,
        baseNumber: 2,
        text: v!.versions.at(-1)!.paragraphs.join("\n\n"),
        decisions: v!.versions.at(-1)!.decisions.map((d, index) => ({ index, text: d.text })),
      }),
    ).toEqual({ ok: false, error: "noChange" });
  });

  it("note and restore create new versions; none is deleted", async () => {
    as("rui.almeida", "ADMIN");
    expect(
      await summary.addNoteAction({
        meetingId,
        baseNumber: 2,
        text: "  Confirmado por telefone.  ",
      }),
    ).toEqual({ ok: true, number: 3 });
    expect(await summary.restoreVersionAction({ meetingId, baseNumber: 3, number: 1 })).toEqual({
      ok: true,
      number: 4,
    });
    const versions = await testDb.summaryVersion.findMany({
      where: { meetingId },
      orderBy: { number: "asc" },
    });
    expect(versions.map((v) => v.number)).toEqual([1, 2, 3, 4]);
    expect(versions[2]!.notes).toMatchObject([
      { text: "Confirmado por telefone.", byId: member.get("rui.almeida") },
    ]);
    expect(versions[3]).toMatchObject({
      changes: [{ code: "restored", number: 1 }],
      paragraphs: versions[0]!.paragraphs,
    });
    expect(await testDb.decision.findMany({ where: { meetingId } })).toMatchObject([
      { text: "A formação passa a um orçamento separado.", origin: "AI" },
    ]);
    // Restoring the current one makes no sense.
    expect(await summary.restoreVersionAction({ meetingId, baseNumber: 4, number: 4 })).toEqual({
      ok: false,
      error: "invalidState",
    });
  });
});

describe("share", () => {
  it("with a colleague (summary only) and by email; the colleague is notified and reads only what they received", async () => {
    as("joana.faria", "USER");
    mocks.emails.length = 0;
    const result = await shareMeetingAction({
      meetingId,
      memberIds: [member.get("tiago.moreira")!],
      emails: ["Carla.Nunes@ClienteNorte.example"],
      include: { summary: true, tasks: false, transcript: false },
    });
    expect(result).toEqual({ ok: true, members: 1, emails: 1 });

    const shared = await notified("MEETING_SHARED");
    expect(shared.map((n) => n.recipientId)).toEqual([member.get("tiago.moreira")]);
    expect(await testDb.meetingShare.findFirstOrThrow({ where: { meetingId } })).toMatchObject({
      memberId: member.get("tiago.moreira"),
      includeSummary: true,
      includeTasks: false,
      includeTranscript: false,
    });
    expect(mocks.emails).toHaveLength(1);
    expect(mocks.emails[0]).toMatchObject({
      kind: "meetingSummary",
      to: "carla.nunes@clientenorte.example",
      replyTo: `joana.faria@${EMAIL_DOMAIN}`,
      subject: "Resumo da reunião «Revisão de proposta»",
    });
    expect(mocks.emails[0]!.text).toContain(
      "Joana Faria partilhou consigo o resumo da reunião «Revisão de proposta».",
    );
    expect(mocks.emails[0]!.text).toContain(
      "1. A formação passa a um orçamento separado. (Rui Almeida · 00:05:02)",
    );
    expect(mocks.emails[0]!.text).not.toContain("Enviar a proposta");
    expect(mocks.emails[0]!.attachments).toBeUndefined();
    expect(await testDb.emailShare.findFirstOrThrow({ where: { meetingId } })).toMatchObject({
      versionNumber: 4,
    });

    // Tiago sees the summary, without transcript or tasks, and cannot edit, share or create tasks.
    as("tiago.moreira", "USER");
    const view = await detail();
    expect(view).toMatchObject({
      parts: { summary: true, tasks: false, transcript: false },
      canEdit: false,
      canShare: false,
      canCreateTask: false,
      sharedBy: "Joana Faria",
      segments: [],
      tasks: [],
    });
    expect(view!.versions).toHaveLength(4);
    expect(await summary.addNoteAction({ meetingId, baseNumber: 4, text: "x" })).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(
      await shareMeetingAction({
        meetingId,
        memberIds: [],
        emails: ["x@y.example"],
        include: { summary: true, tasks: false, transcript: false },
      }),
    ).toEqual({ ok: false, error: "forbidden" });
    expect(
      await saveMeetingTaskAction({
        meetingId,
        taskId: "",
        text: "x",
        ownerId: member.get("tiago.moreira")!,
        dueDate: "",
        notes: "",
      }),
    ).toEqual({ ok: false, error: "forbidden" });
  });

  it("sharing again only adds parts; the transcript goes as an attachment", async () => {
    as("joana.faria", "USER");
    mocks.emails.length = 0;
    await shareMeetingAction({
      meetingId,
      memberIds: [member.get("tiago.moreira")!],
      emails: ["carla.nunes@clientenorte.example"],
      include: { summary: false, tasks: true, transcript: true },
    });
    expect(await testDb.meetingShare.findFirstOrThrow({ where: { meetingId } })).toMatchObject({
      includeSummary: true,
      includeTasks: true,
      includeTranscript: true,
    });
    // No new notification for those who already had the meeting.
    expect(await notified("MEETING_SHARED")).toHaveLength(1);
    expect(mocks.emails[0]!.text).toContain(
      "- Enviar a proposta (rui.almeida · Sem prazo)".replace("rui.almeida", "Rui Almeida"),
    );
    expect(mocks.emails[0]!.attachments).toEqual([
      {
        filename: "transcricao.txt",
        content: "[00:05:02] Rui Almeida: Separamos a formação.",
        contentType: "text/plain; charset=utf-8",
      },
    ]);
  });

  it("a colleague's email counts as the colleague; without recipients or parts, rejects", async () => {
    as("joana.faria", "USER");
    mocks.emails.length = 0;
    expect(
      await shareMeetingAction({
        meetingId,
        memberIds: [],
        emails: [`Sofia.Rocha@${EMAIL_DOMAIN}`],
        include: { summary: true, tasks: false, transcript: false },
      }),
    ).toEqual({ ok: true, members: 1, emails: 0 });
    expect(mocks.emails).toHaveLength(0);
    expect(
      await shareMeetingAction({
        meetingId,
        memberIds: [],
        emails: [],
        include: { summary: true, tasks: false, transcript: false },
      }),
    ).toEqual({ ok: false, error: "invalidInput" });
    expect(
      await shareMeetingAction({
        meetingId,
        memberIds: [member.get("sofia.rocha")!],
        emails: [],
        include: { summary: false, tasks: false, transcript: false },
      }),
    ).toEqual({ ok: false, error: "invalidInput" });
  });
});

describe("project and isolation", () => {
  it("whoever edits changes the project; the tasks follow it", async () => {
    as("joana.faria", "USER");
    expect(
      await setMeetingProjectAction({ meetingId, projectId: project.get("2026-021")! }),
    ).toEqual({ ok: true });
    expect((await testDb.meeting.findUniqueOrThrow({ where: { id: meetingId } })).projectId).toBe(
      project.get("2026-021"),
    );
    expect((await testDb.task.findFirstOrThrow({ where: { meetingId } })).projectId).toBe(
      project.get("2026-021"),
    );
    as("tiago.moreira", "USER");
    expect(await setMeetingProjectAction({ meetingId, projectId: "" })).toEqual({
      ok: false,
      error: "forbidden",
    });
  });

  it("each person only chooses the projects they can access", async () => {
    const set = (code: string) =>
      setMeetingProjectAction({ meetingId, projectId: code && (project.get(code) ?? code) });
    const codes = async () => (await detail())!.projects.map((p) => p.code);
    const restore = () =>
      testDb.meeting.update({
        where: { id: meetingId },
        data: { projectId: project.get("2026-014") },
      });
    await restore();

    // Joana sent the assistant: the projects of her team (2026-009 belongs to Tiago's team).
    as("joana.faria", "USER");
    expect(await codes()).toEqual(["2026-014", "2026-021"]);
    expect((await detail())!.canUnsetProject).toBe(true);
    expect(await set("2026-009")).toEqual({ ok: false, error: "forbidden" });

    // The current project always appears, even outside one's own; choosing it again is not an
    // error.
    await testDb.meeting.update({
      where: { id: meetingId },
      data: { projectId: project.get("2026-009") },
    });
    expect(await codes()).toEqual(["2026-009", "2026-014", "2026-021"]);
    expect(await set("2026-009")).toEqual({ ok: true });
    await restore();

    // Marta is the project's PM and was not present: she must not lose access.
    as("marta.silva", "PM", companyId, ["2026-014"]);
    expect(await codes()).toEqual(["2026-014"]);
    expect((await detail())!.canUnsetProject).toBe(false);
    expect(await set("")).toEqual({ ok: false, error: "forbidden" });
    expect(await set("2026-021")).toEqual({ ok: false, error: "forbidden" });
    as("marta.silva", "PM", companyId, ["2026-014", "2026-009"]);
    expect(await set("2026-009")).toEqual({ ok: true });

    // The admin chooses any project in the company, never from another.
    as("rui.almeida", "ADMIN");
    expect(await codes()).toEqual(["2026-009", "2026-014", "2026-021"]);
    expect(await set("")).toEqual({ ok: true });
    const foreign = await testDb.project.create({
      data: { companyId: otherId, code: "X-1", name: "De outra empresa" },
    });
    expect(await set(foreign.id)).toEqual({ ok: false, error: "invalidInput" });
    expect((await testDb.meeting.findUniqueOrThrow({ where: { id: meetingId } })).projectId).toBe(
      null,
    );
    await restore();
  });

  it("another company cannot see, edit or share", async () => {
    const paulo = (await testDb.member.findFirstOrThrow({ where: { companyId: otherId } })).id;
    member.set("paulo", paulo);
    as("paulo", "ADMIN", otherId);
    expect(await detail()).toBeNull();
    expect(await summary.addNoteAction({ meetingId, baseNumber: 6, text: "x" })).toEqual({
      ok: false,
      error: "notFound",
    });
    expect(
      await shareMeetingAction({
        meetingId,
        memberIds: [],
        emails: ["x@y.example"],
        include: { summary: true, tasks: false, transcript: false },
      }),
    ).toEqual({ ok: false, error: "notFound" });
    expect(await setMeetingProjectAction({ meetingId, projectId: "" })).toEqual({
      ok: false,
      error: "notFound",
    });
  });
});
