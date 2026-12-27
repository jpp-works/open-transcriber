import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { EMAIL_DOMAIN } from "@/prisma/seed/example-company";
import { writeSeed } from "@/prisma/seed/write";
import type { OutgoingEmail } from "@/server/email/send";
import type {
  SummaryClient,
  SummaryInput,
  SummaryOutput,
} from "@/server/integrations/anthropic/types";
import { resetTestDb, testDb } from "@/tests/integration/db";

// "Mentioned": when the AI hears that a task belongs to someone who is not a colleague on the
// platform, the task goes to whoever sent the assistant and stores "Mentioned: Name Surname". It
// appears on the board, in the panels, in the meeting, in the export and in the sharing email.
// Note: the AI here is simulated; these tests prove the path of the data, not what the real AI will
// answer.

const mocks = vi.hoisted(() => ({ ctx: null as unknown, emails: [] as OutgoingEmail[] }));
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
vi.mock("@/server/notifications/email-warning", () => ({ warnByEmail: () => {} }));
vi.mock("@/server/meetings/summary-runner", () => ({ scheduleSummary: () => {} }));

const { generateSummary } = await import("./summary");
const { emailMeeting } = await import("./share-email");
const { loadMeetingDetail } = await import("@/server/data/meeting-detail");
const { loadTaskBoard } = await import("@/server/data/tasks");
const { scopeToCompany } = await import("@/server/data/scoped");
const { buildExport } = await import("@/server/exports/document");
const { toMarkdown } = await import("@/server/exports/formats");
const { saveMeetingTaskAction } = await import("@/server/actions/tasks");

const NOW = new Date("2026-12-04T12:00:00Z");
const now = () => NOW;

let companyId: string;
let joana: string;
let marta: string;
let meetingId: string;

/** A Claude that always returns the same and stores what it was asked. */
class FixedClaude implements SummaryClient {
  inputs: SummaryInput[] = [];
  constructor(private readonly output: SummaryOutput) {}
  async summarize(input: SummaryInput) {
    this.inputs.push(input);
    return { output: this.output, model: "claude-teste" };
  }
  async personal(): Promise<never> {
    throw new Error("Not used in these tests.");
  }
}

const claude = new FixedClaude({
  title: null,
  paragraphs: ["Arranque do cliente."],
  decisions: [],
  tasks: [
    // The AI returns the name exactly as in the participants list.
    {
      text: "Configurar o equipamento",
      owner: null,
      dueDate: null,
      notes: null,
      mentioned: "Alda Isabel Barros",
    },
    // If it comes as "Surname, Name", it becomes "Name Surname".
    {
      text: "Enviar as amostras",
      owner: null,
      dueDate: null,
      notes: null,
      mentioned: "Matos, Rui",
    },
    // For a colleague: no "Mentioned", even if the AI sends it.
    { text: "Rever a proposta", owner: "C2", dueDate: null, notes: null, mentioned: "Marta" },
    // With nobody named: it just goes to whoever sent the assistant.
    { text: "Marcar a próxima reunião", owner: null, dueDate: null, notes: null, mentioned: null },
  ],
});

function asJoana() {
  mocks.ctx = {
    kind: "member",
    role: "USER",
    memberId: joana,
    userId: "u-joana",
    companyId,
    companyName: "Empresa",
    companyTimeZone: "Europe/Lisbon",
    name: "Joana Faria",
    email: `joana.faria@${EMAIL_DOMAIN}`,
    locale: "pt",
    managedProjectIds: new Set<string>(),
  };
  return mocks.ctx as never;
}
const db = () => scopeToCompany(testDb, companyId);
const taskOf = (text: string) => testDb.task.findFirstOrThrow({ where: { meetingId, text } });

beforeAll(async () => {
  await resetTestDb();
  ({ exampleId: companyId } = await writeSeed(
    testDb,
    { regular: "x", temporary: "y" },
    "d@x.test",
  ));
  const byEmail = async (key: string) =>
    (
      await testDb.member.findFirstOrThrow({
        where: { companyId, user: { email: `${key}@${EMAIL_DOMAIN}` } },
      })
    ).id;
  joana = await byEmail("joana.faria");
  marta = await byEmail("marta.silva");
  meetingId = (
    await testDb.meeting.create({
      data: {
        id: randomUUID(),
        companyId,
        title: "Arranque do cliente",
        platform: "TEAMS",
        meetingUrl: `https://teams.microsoft.com/l/meetup-join/${randomUUID()}`,
        sentById: joana,
        status: "PROCESSING",
        startAt: NOW,
        language: "pt",
        summaryState: "PENDING",
        summaryStateAt: NOW,
      },
    })
  ).id;
  await testDb.meetingParticipant.createMany({
    data: [
      { companyId, meetingId, name: "Barros, Alda Isabel" },
      {
        companyId,
        meetingId,
        name: "Marta Silva",
        email: `marta.silva@${EMAIL_DOMAIN}`,
        memberId: marta,
      },
    ],
  });
  await testDb.transcriptSegment.create({
    data: {
      companyId,
      meetingId,
      position: 0,
      speaker: "Barros, Alda Isabel",
      startMs: 2000,
      endMs: 8000,
      text: "Eu configuro o equipamento.",
    },
  });
  expect(await generateSummary({ db: testDb, claude, now }, meetingId)).toBe("done");
}, 120_000);

afterAll(async () => {
  await testDb.$disconnect();
});

describe('AI tasks with "Mentioned"', () => {
  it('the AI receives the participants list as "Name Surname"', () => {
    expect(claude.inputs[0]!.participants).toEqual(
      expect.arrayContaining(["Alda Isabel Barros", "Marta Silva"]),
    );
  });

  it('a task for an external person goes to whoever sent the assistant and shows "Mentioned"', async () => {
    expect(await taskOf("Configurar o equipamento")).toMatchObject({
      ownerId: joana,
      mentionedName: "Alda Isabel Barros",
    });
  });

  it('"Mentioned" is stored as "Name Surname"', async () => {
    expect((await taskOf("Enviar as amostras")).mentionedName).toBe("Rui Matos");
  });

  it('a task for a colleague has no "Mentioned"; nor does one with nobody named', async () => {
    // C1 is Joana (who sent it), C2 is Marta (present, by email).
    expect(claude.inputs[0]!.colleagues.map((c) => c.name)).toEqual(["Joana Faria", "Marta Silva"]);
    expect(await taskOf("Rever a proposta")).toMatchObject({ ownerId: marta, mentionedName: null });
    expect(await taskOf("Marcar a próxima reunião")).toMatchObject({
      ownerId: joana,
      mentionedName: null,
    });
  });

  it('tasks created by hand have no "Mentioned"', async () => {
    asJoana();
    const result = await saveMeetingTaskAction({
      meetingId,
      taskId: "",
      text: "Tarefa criada à mão",
      ownerId: joana,
      dueDate: "",
      notes: "",
    });
    expect(result.ok).toBe(true);
    expect((await taskOf("Tarefa criada à mão")).mentionedName).toBeNull();
  });

  it("appears in the meeting and on the Tasks board", async () => {
    const detail = (await loadMeetingDetail(db(), asJoana(), meetingId))!;
    expect(detail.tasks.find((t) => t.text === "Configurar o equipamento")!.mentionedName).toBe(
      "Alda Isabel Barros",
    );
    const board = await loadTaskBoard(db(), asJoana(), {
      view: "mine",
      q: "",
      project: null,
      person: null,
    });
    expect(board.find((t) => t.text === "Configurar o equipamento")!.mentionedName).toBe(
      "Alda Isabel Barros",
    );
  });

  it("appears in the export and in the sharing email", async () => {
    const md = toMarkdown(
      await buildExport(db(), meetingId, {
        locale: "pt",
        timeZone: "Europe/Lisbon",
        transcript: false,
      }),
    );
    expect(md).toContain(
      "- Configurar o equipamento _(Joana Faria · Mencionado: Alda Isabel Barros",
    );

    mocks.emails.length = 0;
    await emailMeeting({
      companyId,
      meetingId,
      emails: ["cliente@exemplo.test"],
      include: { summary: true, tasks: true, transcript: false },
      sharer: { memberId: joana, name: "Joana Faria", email: `joana.faria@${EMAIL_DOMAIN}` },
      locale: "pt",
      timeZone: "Europe/Lisbon",
    });
    expect(mocks.emails[0]!.text).toContain("Joana Faria · Mencionado: Alda Isabel Barros");
  });

  it('changing the owner by hand does not delete "Mentioned"', async () => {
    // The admin (Rui Almeida) moves the task to Marta.
    asJoana();
    Object.assign(mocks.ctx as object, {
      role: "ADMIN",
      memberId: (
        await testDb.member.findFirstOrThrow({
          where: { companyId, user: { email: `rui.almeida@${EMAIL_DOMAIN}` } },
        })
      ).id,
    });
    const task = await taskOf("Configurar o equipamento");
    const result = await saveMeetingTaskAction({
      meetingId,
      taskId: task.id,
      text: task.text,
      ownerId: marta,
      dueDate: "",
      notes: "",
    });
    expect(result.ok).toBe(true);
    expect(await taskOf("Configurar o equipamento")).toMatchObject({
      ownerId: marta,
      mentionedName: "Alda Isabel Barros",
    });
  });
});
