import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { writeSeed } from "@/prisma/seed/write";
import type { OutgoingEmail } from "@/server/email/send";
import { SimulatedSummaryClient } from "@/server/integrations/anthropic/simulated";
import type { SummaryInput } from "@/server/integrations/anthropic/types";
import { resetTestDb, testDb } from "@/tests/integration/db";

// The project chosen after the summary. The two questions (generate again with the brief; apply the
// project's auto-sharing) and what each "yes" and "no" does.

const mocks = vi.hoisted(() => ({
  ctx: null as unknown,
  emails: [] as OutgoingEmail[],
  scheduled: [] as string[],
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
vi.mock("@/server/meetings/summary-runner", () => ({
  scheduleSummary: (id: string) => mocks.scheduled.push(id),
}));
vi.mock("@/server/notifications/email-warning", () => ({ warnByEmail: () => {} }));

const { setMeetingProjectAction, shareMeetingAction } = await import("@/server/actions/share");
const { saveSummaryEditAction } = await import("@/server/actions/summary");
const questions = await import("@/server/actions/project-questions");
const { generateSummary } = await import("./summary");

const NOW = new Date("2026-11-12T15:00:00Z");
const CARLA = "carla.nunes@cliente-norte.test";

let companyId: string;
const member = new Map<string, string>();
const project = new Map<string, string>();
const id = (key: string) => member.get(key)!;

const asAdmin = () => {
  mocks.ctx = {
    kind: "member",
    role: "ADMIN",
    memberId: id("rui.almeida"),
    userId: "u-rui",
    name: "Rui Almeida",
    email: "rui.almeida@example.test",
    locale: "pt",
    companyId,
    companyName: "Exemplo",
    companyLogoKey: null,
    companyShowLogo: false,
    companyTimeZone: "Europe/Lisbon",
    isDemo: false,
    managedProjectIds: new Set(),
  };
};

class RecordingClient extends SimulatedSummaryClient {
  inputs: SummaryInput[] = [];
  async summarize(input: SummaryInput) {
    this.inputs.push(input);
    return super.summarize(input);
  }
}

/** Meeting without a project, with the AI summary already done and one AI task. */
async function summarizedMeeting(summaryState: "DONE" | "FAILED" | "PENDING" = "DONE") {
  const meetingId = (
    await testDb.meeting.create({
      data: {
        id: randomUUID(),
        companyId,
        title: "Revisão de proposta",
        titleIsDefault: false,
        platform: "TEAMS",
        meetingUrl: `https://teams.microsoft.com/l/meetup-join/${randomUUID()}`,
        sentById: id("joana.faria"),
        status: "READY",
        startAt: NOW,
        language: "pt",
        summaryState,
        summaryStateAt: NOW,
      },
    })
  ).id;
  await testDb.transcriptSegment.create({
    data: {
      companyId,
      meetingId,
      position: 0,
      speaker: "Carla Nunes",
      startMs: 2000,
      endMs: 8000,
      text: "A formação do BIM pode ficar num orçamento separado?",
    },
  });
  await testDb.meetingParticipant.create({
    data: { companyId, meetingId, name: "Carla Nunes", email: CARLA },
  });
  await testDb.summaryVersion.create({
    data: {
      companyId,
      meetingId,
      number: 1,
      authorId: null,
      changes: [{ code: "aiGenerated" }],
      paragraphs: ["Falou-se da formação."],
      decisions: [],
    },
  });
  await testDb.task.create({
    data: {
      companyId,
      meetingId,
      text: "Enviar o orçamento",
      ownerId: id("joana.faria"),
      createdById: null,
    },
  });
  return meetingId;
}

const choose = (meetingId: string, code: string | null) =>
  setMeetingProjectAction({ meetingId, projectId: code ? project.get(code)! : "" });

const addBrief = (code: string, text: string) =>
  testDb.projectBrief.create({
    data: {
      companyId,
      projectId: project.get(code)!,
      number: 1,
      text,
      sourceIds: [],
      leftOutIds: [],
    },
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
  for (const p of await testDb.project.findMany({ where: { companyId } })) {
    project.set(p.code, p.id);
  }
  // Rule of project 2026-014: Sofia and the external people. "Any meeting" rule: Tiago (does not
  // count when the project is chosen later).
  const sofia = await testDb.sharingRule.create({
    data: {
      companyId,
      kind: "PROJECT",
      projectId: project.get("2026-014"),
      team: false,
      externals: true,
      includeTasks: true,
      includeTranscript: false,
      enabled: true,
    },
  });
  await testDb.sharingRulePerson.create({
    data: { companyId, ruleId: sofia.id, memberId: id("sofia.rocha") },
  });
  const all = await testDb.sharingRule.create({
    data: { companyId, kind: "ALL", team: false, externals: false, enabled: true },
  });
  await testDb.sharingRulePerson.create({
    data: { companyId, ruleId: all.id, memberId: id("tiago.moreira") },
  });
  await addBrief("2026-014", "Siglas: BIM = modelação da informação da construção.");
}, 120_000);

afterAll(async () => {
  await testDb.$disconnect();
});

describe("project chosen after the summary", () => {
  it("no question before the summary, with a failed summary or without a project", async () => {
    asAdmin();
    expect(await choose(await summarizedMeeting("PENDING"), "2026-014")).toEqual({ ok: true });
    expect(await choose(await summarizedMeeting("FAILED"), "2026-014")).toEqual({ ok: true });
    const done = await summarizedMeeting();
    const chosen = await choose(done, "2026-014");
    expect(chosen.ok && chosen.questions).toBeTruthy();
    expect(await choose(done, null)).toEqual({ ok: true });
  });

  it("asks both, with the counts, and warns when the summary was edited by hand", async () => {
    asAdmin();
    const meetingId = await summarizedMeeting();
    expect(await choose(meetingId, "2026-014")).toEqual({
      ok: true,
      questions: { regenerate: { editedByHand: false }, sharing: { colleagues: 1, emails: 1 } },
    });

    const edited = await summarizedMeeting();
    await testDb.summaryVersion.create({
      data: {
        companyId,
        meetingId: edited,
        number: 2,
        authorId: id("rui.almeida"),
        changes: [],
        paragraphs: ["Editado."],
        decisions: [],
      },
    });
    const result = await choose(edited, "2026-014");
    expect(result.ok && result.questions?.regenerate).toEqual({ editedByHand: true });
  });

  it("without a brief, only the sharing question; without project rules, none", async () => {
    asAdmin();
    // 2026-021: no brief, with one rule (Tiago).
    const rule = await testDb.sharingRule.create({
      data: {
        companyId,
        kind: "PROJECT",
        projectId: project.get("2026-021"),
        team: false,
        externals: false,
        enabled: true,
      },
    });
    await testDb.sharingRulePerson.create({
      data: { companyId, ruleId: rule.id, memberId: id("tiago.moreira") },
    });
    expect(await choose(await summarizedMeeting(), "2026-021")).toEqual({
      ok: true,
      questions: { regenerate: null, sharing: { colleagues: 1, emails: 0 } },
    });
    // 2026-009: no brief and no rules.
    expect(await choose(await summarizedMeeting(), "2026-009")).toEqual({ ok: true });
  });

  it("uses the most recent version of the brief", async () => {
    await testDb.projectBrief.create({
      data: {
        companyId,
        projectId: project.get("2026-009")!,
        number: 1,
        text: "Antiga.",
        sourceIds: [],
        leftOutIds: [],
      },
    });
    await testDb.projectBrief.create({
      data: {
        companyId,
        projectId: project.get("2026-009")!,
        number: 2,
        text: "Nova.",
        sourceIds: [],
        leftOutIds: [],
      },
    });
    const meetingId = await summarizedMeeting("PENDING");
    await testDb.meeting.update({
      where: { id: meetingId },
      data: { projectId: project.get("2026-009") },
    });
    const claude = new RecordingClient();
    await generateSummary({ db: testDb, claude, now: () => NOW }, meetingId);
    expect(claude.inputs[0]?.projectBrief).toBe("Nova.");
  });

  it("share: only the project's rules, on behalf of whoever answered, without repeating", async () => {
    asAdmin();
    const meetingId = await summarizedMeeting();
    await choose(meetingId, "2026-014");
    mocks.emails.length = 0;
    const ids = { meetingId, projectId: project.get("2026-014") };
    expect(await questions.applyProjectSharingAction(ids)).toEqual({
      ok: true,
      colleagues: 1,
      emails: 1,
    });
    const shares = await testDb.meetingShare.findMany({ where: { meetingId } });
    expect(shares.map((s) => [s.memberId, s.sharedById, s.automatic])).toEqual([
      [id("sofia.rocha"), id("rui.almeida"), true],
    ]);
    expect(mocks.emails.map((e) => e.to)).toEqual([CARLA]);
    // Already answered: a second time sends nothing more.
    expect(await questions.applyProjectSharingAction(ids)).toEqual({
      ok: false,
      error: "invalidState",
    });
    expect(await testDb.meetingShare.count({ where: { meetingId } })).toBe(1);
    expect(
      (
        await testDb.auditLog.findMany({
          where: { entityId: meetingId, action: "meeting.projectQuestion" },
          orderBy: { at: "asc" },
        })
      ).map((a) => a.after),
    ).toContainEqual({
      projectId: project.get("2026-014"),
      question: "sharing",
      answer: "yes",
      colleagues: 1,
      emails: 1,
    });
  });

  it("generate again: new version with the brief; decisions replaced, tasks and title stay", async () => {
    asAdmin();
    const meetingId = await summarizedMeeting();
    await choose(meetingId, "2026-014");
    const ids = { meetingId, projectId: project.get("2026-014") };
    expect(await questions.regenerateWithProjectContextAction(ids)).toEqual({ ok: true });
    expect(mocks.scheduled).toContain(meetingId);
    const claude = new RecordingClient();
    expect(await generateSummary({ db: testDb, claude, now: () => NOW }, meetingId)).toBe("done");
    expect(claude.inputs[0]?.projectBrief).toBe(
      "Siglas: BIM = modelação da informação da construção.",
    );
    expect(claude.inputs[0]?.meeting.titleIsDefault).toBe(false);
    const meeting = await testDb.meeting.findUniqueOrThrow({
      where: { id: meetingId },
      include: { summaryVersions: true, tasks: true },
    });
    expect(meeting.title).toBe("Revisão de proposta");
    expect(meeting.summaryState).toBe("DONE");
    expect(meeting.summaryVersions.map((v) => v.number).sort()).toEqual([1, 2]);
    expect(meeting.tasks.map((t) => t.text)).toEqual(["Enviar o orçamento"]);
  });

  it("while generating again: no editing and sharing waits; generate again only once", async () => {
    asAdmin();
    const meetingId = await summarizedMeeting();
    await choose(meetingId, "2026-014");
    const ids = { meetingId, projectId: project.get("2026-014") };
    expect(await questions.regenerateWithProjectContextAction(ids)).toEqual({ ok: true });
    expect(
      await saveSummaryEditAction({ meetingId, baseNumber: 1, text: "Editado.", decisions: [] }),
    ).toEqual({ ok: false, error: "invalidState" });
    expect(await questions.applyProjectSharingAction(ids)).toEqual({
      ok: false,
      error: "invalidState",
    });
    expect(await questions.summaryStateAction(meetingId)).toEqual({ ok: true, state: "PENDING" });
    await generateSummary({ db: testDb, claude: new RecordingClient(), now: () => NOW }, meetingId);
    expect(await questions.summaryStateAction(meetingId)).toEqual({ ok: true, state: "DONE" });
    // Already answered: it is not generated again.
    expect(await questions.regenerateWithProjectContextAction(ids)).toEqual({
      ok: false,
      error: "invalidState",
    });
    // After the new summary, sharing is allowed.
    expect((await questions.applyProjectSharingAction(ids)).ok).toBe(true);
  });

  it("only the person who chose the project answers, and only after the summary", async () => {
    asAdmin();
    const meetingId = await summarizedMeeting();
    await choose(meetingId, "2026-014");
    const ids = { meetingId, projectId: project.get("2026-014") };
    // Another person with the same access (admin), who did not choose the project.
    mocks.ctx = { ...(mocks.ctx as object), userId: "u-outro" };
    expect(await questions.regenerateWithProjectContextAction(ids)).toEqual({
      ok: false,
      error: "invalidState",
    });
    // A meeting created with the project: there never was a question.
    asAdmin();
    const born = await summarizedMeeting();
    await testDb.meeting.update({
      where: { id: born },
      data: { projectId: project.get("2026-014") },
    });
    expect(await questions.regenerateWithProjectContextAction({ ...ids, meetingId: born })).toEqual(
      { ok: false, error: "invalidState" },
    );
  });

  it('two "yes" answers at the same time: the external email goes only once', async () => {
    asAdmin();
    const meetingId = await summarizedMeeting();
    await choose(meetingId, "2026-014");
    mocks.emails.length = 0;
    const ids = { meetingId, projectId: project.get("2026-014") };
    const results = await Promise.all([
      questions.applyProjectSharingAction(ids),
      questions.applyProjectSharingAction(ids),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(mocks.emails.map((e) => e.to)).toEqual([CARLA]);
  });

  it('"no" is logged; with the meeting in another project it can no longer be answered', async () => {
    asAdmin();
    const meetingId = await summarizedMeeting();
    await choose(meetingId, "2026-014");
    const ids = { meetingId, projectId: project.get("2026-014") };
    expect(
      await questions.declineProjectQuestionAction({ ...ids, question: "regenerate" }),
    ).toEqual({ ok: true });
    await choose(meetingId, "2026-021");
    expect(await questions.applyProjectSharingAction(ids)).toEqual({
      ok: false,
      error: "invalidState",
    });
    expect(await testDb.meetingShare.count({ where: { meetingId } })).toBe(0);
  });

  it("without being able to edit, or in another company's meeting, cannot answer", async () => {
    asAdmin();
    const meetingId = await summarizedMeeting();
    await choose(meetingId, "2026-014");
    const ids = { meetingId, projectId: project.get("2026-014") };
    // Tiago received the meeting as shared: he sees it, but cannot edit.
    expect(
      (
        await shareMeetingAction({
          meetingId,
          memberIds: [id("tiago.moreira")],
          emails: [],
          include: { summary: true, tasks: false, transcript: false },
        })
      ).ok,
    ).toBe(true);
    mocks.ctx = {
      ...(mocks.ctx as object),
      role: "USER",
      memberId: id("tiago.moreira"),
      userId: "u-tiago",
    };
    expect(await questions.applyProjectSharingAction(ids)).toEqual({
      ok: false,
      error: "forbidden",
    });
    // Another company: the meeting does not exist for it.
    asAdmin();
    mocks.ctx = { ...(mocks.ctx as object), companyId: "outra-empresa" };
    expect(await questions.applyProjectSharingAction(ids)).toEqual({
      ok: false,
      error: "notFound",
    });
  });
});
