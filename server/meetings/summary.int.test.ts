import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { EMAIL_DOMAIN } from "@/prisma/seed/example-company";
import { writeSeed } from "@/prisma/seed/write";
import { SimulatedSummaryClient } from "@/server/integrations/anthropic/simulated";
import type {
  SummaryClient,
  SummaryInput,
  SummaryOutput,
} from "@/server/integrations/anthropic/types";
import { resetTestDb, testDb } from "@/tests/integration/db";

// The general summary with Claude (simulated or tailored to each case): version 1, decisions with
// speaker and minute, tasks with owner and due date, title, Ready and "Summary ready".

vi.mock("@/server/data/db", async () => {
  const { testDb } = await import("@/tests/integration/db");
  return { prisma: testDb };
});
const { generateSummary, resumeSummaries, MAX_ATTEMPTS, RETRY_AFTER_MS } =
  await import("./summary");

// Thursday, 12 Nov 2026: "até sexta-feira" (by Friday) is 13 Nov.
const NOW = new Date("2026-11-12T15:00:00Z");
let clock = NOW.getTime();
const now = () => new Date(clock);

let companyId: string;
let joana: string;
let marta: string;

/** A Claude that always returns the same and records what it was asked. */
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

class BrokenClaude implements SummaryClient {
  calls = 0;
  async summarize(): Promise<never> {
    this.calls++;
    throw new Error("API em baixo");
  }
  async personal(): Promise<never> {
    throw new Error("API em baixo");
  }
}

const LINES: [string, string][] = [
  ["Marta Silva", "Bom dia a todos. Vamos rever a proposta para o cliente Norte."],
  ["Carla Nunes", "Do nosso lado, o prazo de entrega é o ponto mais importante."],
  ["Marta Silva", "Combinado. Enviamos a proposta revista até sexta-feira."],
  ["Carla Nunes", "A formação pode ficar num orçamento separado?"],
  ["Marta Silva", "Sim, fica separada. Decidimos assim e eu trato do envio."],
];

/** A meeting being Processed, with the transcript stored and the summary pending. */
async function processedMeeting(lines = LINES, title = "Reunião Teams", titleIsDefault = true) {
  const meeting = await testDb.meeting.create({
    data: {
      id: randomUUID(),
      companyId,
      title,
      titleIsDefault,
      platform: "TEAMS",
      meetingUrl: `https://teams.microsoft.com/l/meetup-join/${randomUUID()}`,
      sentById: joana,
      status: "PROCESSING",
      startAt: NOW,
      language: "pt",
      summaryState: "PENDING",
      summaryStateAt: NOW,
    },
  });
  await testDb.transcriptSegment.createMany({
    data: lines.map(([speaker, text], position) => ({
      companyId,
      meetingId: meeting.id,
      position,
      speaker,
      startMs: 2000 + position * 7000,
      endMs: 8000 + position * 7000,
      text,
    })),
  });
  await testDb.meetingParticipant.createMany({
    data: [
      {
        companyId,
        meetingId: meeting.id,
        name: "Marta Silva",
        email: `marta.silva@${EMAIL_DOMAIN}`,
        memberId: marta,
      },
      { companyId, meetingId: meeting.id, name: "Carla Nunes", email: null },
    ],
  });
  return meeting.id;
}

const meetingOf = (id: string) => testDb.meeting.findUniqueOrThrow({ where: { id } });

beforeAll(async () => {
  await resetTestDb();
  ({ exampleId: companyId } = await writeSeed(
    testDb,
    { regular: "x", temporary: "y" },
    "d@x.test",
  ));
  const byEmail = async (name: string) =>
    (
      await testDb.member.findFirstOrThrow({
        where: { user: { email: `${name}@${EMAIL_DOMAIN}` } },
      })
    ).id;
  joana = await byEmail("joana.faria");
  marta = await byEmail("marta.silva");
}, 120_000);

afterAll(async () => {
  await testDb.$disconnect();
});

describe("generated summary", () => {
  it("stores version 1, the decisions and tasks, changes the title and becomes Ready", async () => {
    const id = await processedMeeting();
    const claude = new SimulatedSummaryClient();
    expect(await generateSummary({ db: testDb, claude, now }, id)).toBe("done");

    const meeting = await meetingOf(id);
    expect(meeting).toMatchObject({
      status: "READY",
      summaryState: "DONE",
      title: "Revisão de proposta",
      titleIsDefault: false,
    });

    const versions = await testDb.summaryVersion.findMany({ where: { meetingId: id } });
    expect(versions).toHaveLength(1);
    expect(versions[0]).toMatchObject({ number: 1, authorId: null, model: "simulado" });
    expect(versions[0]!.changes).toEqual([{ code: "aiGenerated" }]);
    expect((versions[0]!.paragraphs as string[])[0]).toContain("Marta Silva e Carla Nunes");

    // Speaker and minute come from the utterance pointed to, never from Claude.
    const decisions = await testDb.decision.findMany({
      where: { meetingId: id },
      orderBy: { position: "asc" },
    });
    expect(decisions.map((d) => [d.position, d.text, d.speaker, d.startMs, d.origin])).toEqual([
      [1, "Combinado.", "Marta Silva", 16000, "AI"],
      [2, "Sim, fica separada.", "Marta Silva", 30000, "AI"],
    ]);

    // Marta is a colleague who was present: her tasks go to her; due the following Friday.
    const tasks = await testDb.task.findMany({
      where: { meetingId: id },
      orderBy: { text: "asc" },
    });
    expect(
      tasks.map((t) => [
        t.text,
        t.ownerId,
        t.createdById,
        t.dueDate?.toISOString().slice(0, 10),
        t.status,
      ]),
    ).toEqual([
      ["Combinado.", marta, null, "2026-11-13", "TODO"],
      ["Sim, fica separada.", marta, null, undefined, "TODO"],
    ]);

    // "Summary ready" for the company's attendees: whoever sent it and Marta. Nobody else.
    const notifications = await testDb.notification.findMany({
      where: { entityId: id, type: "SUMMARY_READY" },
    });
    expect(notifications.map((n) => n.recipientId).sort()).toEqual([joana, marta].sort());
    expect(notifications[0]!.data).toEqual({ meeting: "Revisão de proposta" });
  });

  it("asks in the meeting's language, with the date, the colleagues and the numbered utterances", async () => {
    const id = await processedMeeting(LINES, "Proposta Norte", false);
    const claude = new FixedClaude({
      title: "Ignorado",
      paragraphs: ["Texto."],
      decisions: [],
      tasks: [],
    });
    await generateSummary({ db: testDb, claude, now }, id);

    const input = claude.inputs[0]!;
    expect(input.language).toBe("pt");
    expect(input.meeting).toMatchObject({
      title: "Proposta Norte",
      titleIsDefault: false,
      date: "2026-11-12",
      weekday: "Thursday",
      timeZone: "Europe/Lisbon",
      project: null,
    });
    // Colleagues: whoever sent it and Marta (present by email). Carla is external.
    expect(input.colleagues.map((c) => c.name)).toEqual(["Joana Faria", "Marta Silva"]);
    expect(input.segments[2]).toMatchObject({
      position: 2,
      speaker: "Marta Silva",
      startMs: 16000,
    });
    // The title only changes when it is the provisional one.
    expect((await meetingOf(id)).title).toBe("Proposta Norte");
  });

  it("discards what comes wrong: non-existent utterance, malformed due date, unknown owner", async () => {
    const id = await processedMeeting();
    const claude = new FixedClaude({
      title: null,
      paragraphs: ["  Um parágrafo.  ", "   "],
      decisions: [
        { text: "Decisão sem fala.", segment: null },
        { text: "Decisão com fala que não existe.", segment: 99 },
        { text: "   ", segment: 1 },
      ],
      tasks: [
        { text: "Rever o orçamento", owner: "C9", dueDate: "sexta", notes: "  " },
        {
          text: "Ligar ao cliente",
          owner: null,
          dueDate: "2026-11-20",
          notes: "Antes da reunião.",
        },
      ],
    });
    await generateSummary({ db: testDb, claude, now }, id);

    const version = await testDb.summaryVersion.findFirstOrThrow({ where: { meetingId: id } });
    expect(version.paragraphs).toEqual(["Um parágrafo."]);
    const decisions = await testDb.decision.findMany({
      where: { meetingId: id },
      orderBy: { position: "asc" },
    });
    expect(decisions.map((d) => [d.text, d.speaker, d.startMs])).toEqual([
      ["Decisão sem fala.", null, null],
      ["Decisão com fala que não existe.", null, null],
    ]);
    // With no colleague identified, the task goes to whoever sent the assistant.
    const tasks = await testDb.task.findMany({
      where: { meetingId: id },
      orderBy: { text: "asc" },
    });
    expect(
      tasks.map((t) => [t.text, t.ownerId, t.dueDate?.toISOString().slice(0, 10) ?? null, t.notes]),
    ).toEqual([
      ["Ligar ao cliente", joana, "2026-11-20", "Antes da reunião."],
      ["Rever o orçamento", joana, null, null],
    ]);
    // The provisional title stays if Claude does not propose another.
    expect((await meetingOf(id)).title).toBe("Reunião Teams");
  });

  it("if the project changes while the AI writes, the tasks are created with the new project", async () => {
    const id = await processedMeeting();
    const project = await testDb.project.findFirstOrThrow({
      where: { companyId, code: "2026-014" },
    });
    class SlowClaude extends FixedClaude {
      override async summarize(input: SummaryInput) {
        await testDb.meeting.update({ where: { id }, data: { projectId: project.id } });
        return super.summarize(input);
      }
    }
    const claude = new SlowClaude({
      title: null,
      paragraphs: ["Texto."],
      decisions: [],
      tasks: [{ text: "Enviar a ata", owner: null, dueDate: null, notes: null }],
    });
    expect(await generateSummary({ db: testDb, claude, now }, id)).toBe("done");
    const tasks = await testDb.task.findMany({ where: { meetingId: id } });
    expect(tasks.map((t) => t.projectId)).toEqual([project.id]);
  });

  it("without utterances, becomes Ready with an empty summary, without calling Claude", async () => {
    const id = await processedMeeting([]);
    const claude = new BrokenClaude();
    expect(await generateSummary({ db: testDb, claude, now }, id)).toBe("done");
    expect(claude.calls).toBe(0);
    expect(await meetingOf(id)).toMatchObject({ status: "READY", summaryState: "DONE" });
    expect(await testDb.summaryVersion.count({ where: { meetingId: id } })).toBe(1);
  });

  it("generating again creates another version and duplicates neither the tasks nor the notification", async () => {
    const id = await processedMeeting();
    const claude = new SimulatedSummaryClient();
    await generateSummary({ db: testDb, claude, now }, id);
    await testDb.meeting.update({ where: { id }, data: { summaryState: "PENDING" } });
    await generateSummary({ db: testDb, claude, now }, id);

    const versions = await testDb.summaryVersion.findMany({
      where: { meetingId: id },
      orderBy: { number: "asc" },
    });
    expect(versions.map((v) => v.number)).toEqual([1, 2]);
    expect(await testDb.decision.count({ where: { meetingId: id } })).toBe(2);
    expect(await testDb.task.count({ where: { meetingId: id } })).toBe(2);
    expect(
      await testDb.notification.count({ where: { entityId: id, type: "SUMMARY_READY" } }),
    ).toBe(2);
  });
});

describe("when Claude fails", () => {
  it("tries later and, after 3 times, becomes Ready with only the transcript", async () => {
    clock = NOW.getTime();
    const id = await processedMeeting();
    const claude = new BrokenClaude();
    const deps = { db: testDb, claude, now };

    expect(await generateSummary(deps, id)).toBe("retry");
    expect(await meetingOf(id)).toMatchObject({
      status: "PROCESSING",
      summaryState: "PENDING",
      summaryAttempts: 1,
    });

    // Right after, the safety net does not try again yet.
    expect(await resumeSummaries(deps, companyId)).toBe(0);
    for (let attempt = 2; attempt <= MAX_ATTEMPTS; attempt++) {
      clock += RETRY_AFTER_MS + 1000;
      expect(await resumeSummaries(deps, companyId)).toBe(1);
    }
    expect(claude.calls).toBe(MAX_ATTEMPTS);
    expect(await meetingOf(id)).toMatchObject({ status: "READY", summaryState: "FAILED" });
    expect(await testDb.summaryVersion.count({ where: { meetingId: id } })).toBe(0);
    // No summary, no "Summary ready".
    expect(await testDb.notification.count({ where: { entityId: id } })).toBe(0);

    // It gave up: the safety net does not insist.
    clock += RETRY_AFTER_MS + 1000;
    expect(await resumeSummaries(deps, companyId)).toBe(0);
  });

  it("a summary being generated does not start again; stuck for over 5 minutes, it restarts", async () => {
    clock = NOW.getTime();
    const id = await processedMeeting();
    await testDb.meeting.update({
      where: { id },
      data: { summaryState: "GENERATING", summaryStateAt: now(), summaryAttempts: 1 },
    });
    const claude = new SimulatedSummaryClient();
    expect(await generateSummary({ db: testDb, claude, now }, id)).toBe("skipped");

    clock += 5 * 60_000 + 1000;
    expect(await resumeSummaries({ db: testDb, claude, now }, companyId)).toBe(1);
    expect(await meetingOf(id)).toMatchObject({ status: "READY", summaryState: "DONE" });
  });
});

describe("isolation", () => {
  it("only resumes the summaries of the requested company", async () => {
    clock = NOW.getTime();
    const id = await processedMeeting();
    clock += RETRY_AFTER_MS + 1000;
    const other = await testDb.company.findFirstOrThrow({ where: { id: { not: companyId } } });
    expect(
      await resumeSummaries({ db: testDb, claude: new SimulatedSummaryClient(), now }, other.id),
    ).toBe(0);
    expect((await meetingOf(id)).summaryState).toBe("PENDING");
  });
});
