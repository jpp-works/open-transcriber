import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { EMAIL_DOMAIN } from "@/prisma/seed/example-company";
import { writeSeed } from "@/prisma/seed/write";
import { SimulatedSummaryClient } from "@/server/integrations/anthropic/simulated";
import { resetTestDb, testDb } from "@/tests/integration/db";

// "For me" (with the simulated Claude) and the exports as Markdown, Word and PDF.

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

const { generatePersonalSummaryAction } = await import("@/server/actions/personal");
const { setSummaryClientForTests } = await import("@/server/integrations/anthropic");
const { buildExport } = await import("./document");
const { toDocx, toMarkdown, toPdf } = await import("./formats");
const { scopeToCompany } = await import("@/server/data/scoped");

let companyId: string;
let meetingId: string;
const member = new Map<string, string>();

const as = (key: string, role: "USER" | "ADMIN" = "USER") => {
  mocks.ctx = {
    kind: "member",
    role,
    memberId: member.get(key),
    userId: `u-${key}`,
    companyId,
    locale: "pt",
    managedProjectIds: new Set(),
  };
};

beforeAll(async () => {
  setSummaryClientForTests(new SimulatedSummaryClient());
  await resetTestDb();
  ({ exampleId: companyId } = await writeSeed(
    testDb,
    { regular: "x", temporary: "y" },
    "d@x.test",
  ));
  for (const m of await testDb.member.findMany({ where: { companyId }, include: { user: true } })) {
    member.set(m.user.email.split("@")[0]!, m.id);
  }
  meetingId = (
    await testDb.meeting.create({
      data: {
        id: randomUUID(),
        companyId,
        title: "Revisão de proposta — cliente Norte",
        platform: "TEAMS",
        meetingUrl: "https://teams.microsoft.com/l/meetup-join/exportar",
        sentById: member.get("joana.faria")!,
        status: "READY",
        startAt: new Date("2026-11-09T14:00:00Z"),
        endAt: new Date("2026-11-09T15:00:00Z"),
      },
    })
  ).id;
  await testDb.meetingParticipant.create({
    data: {
      companyId,
      meetingId,
      name: "Marta Silva",
      email: `marta.silva@${EMAIL_DOMAIN}`,
      memberId: member.get("marta.silva"),
    },
  });
  const lines: [string, string][] = [
    ["Marta Silva", "Bom dia a todos."],
    ["Carla Nunes", "A formação pode ficar num orçamento separado?"],
    ["Marta Silva", "Sim, fica separada. Decidimos assim e eu trato do envio até sexta."],
  ];
  for (const [position, [speaker, text]] of lines.entries()) {
    await testDb.transcriptSegment.create({
      data: {
        companyId,
        meetingId,
        position,
        speaker,
        startMs: 2000 + position * 7000,
        endMs: 8000 + position * 7000,
        text,
      },
    });
  }
  await testDb.summaryVersion.create({
    data: {
      companyId,
      meetingId,
      number: 1,
      changes: [{ code: "aiGenerated" }],
      paragraphs: ["A equipa reviu a proposta com o cliente Norte."],
      decisions: [
        {
          text: "A formação passa a um orçamento separado.",
          speaker: "Marta Silva",
          startMs: 16000,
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
      text: "Enviar a proposta revista",
      ownerId: member.get("marta.silva")!,
      dueDate: new Date("2026-11-13T00:00:00Z"),
    },
  });
}, 120_000);

afterAll(async () => {
  setSummaryClientForTests(null);
  await testDb.$disconnect();
});

describe("For me", () => {
  it("generates from the person's utterances; speaker and minute come from the transcript; only they see it", async () => {
    as("marta.silva");
    expect(await generatePersonalSummaryAction(meetingId)).toEqual({ ok: true });
    const mine = await testDb.personalSummary.findFirstOrThrow({
      where: { meetingId, memberId: member.get("marta.silva") },
    });
    expect(mine.language).toBe("pt");
    expect(mine.content).toMatchObject({
      paragraph: "Falaste 2 vezes nesta reunião. Este resumo foi gerado em modo simulado.",
      mentions: [
        { speaker: "Marta Silva", startMs: 2000, quote: "Bom dia a todos." },
        { speaker: "Marta Silva", startMs: 16000 },
      ],
    });
    // Generating again replaces it (one per person and meeting).
    expect(await generatePersonalSummaryAction(meetingId)).toEqual({ ok: true });
    expect(await testDb.personalSummary.count({ where: { meetingId } })).toBe(1);
  });

  it("anyone it was shared with without the transcript cannot generate it; nor can anyone who does not see the meeting", async () => {
    await testDb.meetingShare.create({
      data: {
        companyId,
        meetingId,
        memberId: member.get("tiago.moreira")!,
        sharedById: member.get("joana.faria")!,
        includeSummary: true,
        includeTasks: false,
        includeTranscript: false,
      },
    });
    as("tiago.moreira");
    expect(await generatePersonalSummaryAction(meetingId)).toEqual({
      ok: false,
      error: "forbidden",
    });
    as("ines.carvalho");
    expect(await generatePersonalSummaryAction(meetingId)).toEqual({
      ok: false,
      error: "notFound",
    });
  });
});

describe("export", () => {
  it("Markdown with the summary, decisions, tasks and (if requested) the transcript", async () => {
    const db = scopeToCompany(testDb, companyId);
    const doc = await buildExport(db, meetingId, {
      locale: "pt",
      timeZone: "Europe/Lisbon",
      transcript: true,
    });
    expect(doc.fileName).toBe("2026-11-09-revisao-de-proposta-cliente-norte");
    const md = toMarkdown(doc);
    expect(md).toContain("# Revisão de proposta — cliente Norte");
    expect(md).toContain("seg, 9 nov 2026 · 14:00 – 15:00 · Teams");
    expect(md).toContain("Participantes: Marta Silva");
    expect(md).toContain("## Resumo · versão 1");
    expect(md).toContain("1. A formação passa a um orçamento separado. _(Marta Silva · 00:00:16)_");
    expect(md).toContain("- Enviar a proposta revista _(Marta Silva · 13 nov 2026)_");
    expect(md).toContain("**00:00:09 Carla Nunes:** A formação pode ficar num orçamento separado?");
    const without = toMarkdown(
      await buildExport(db, meetingId, {
        locale: "pt",
        timeZone: "Europe/Lisbon",
        transcript: false,
      }),
    );
    expect(without).not.toContain("## Transcrição");
  });

  it("Word and PDF are valid files", async () => {
    const doc = await buildExport(scopeToCompany(testDb, companyId), meetingId, {
      locale: "pt",
      timeZone: "Europe/Lisbon",
      transcript: true,
    });
    const docx = await toDocx(doc);
    expect(docx.subarray(0, 2).toString()).toBe("PK");
    const pdf = await toPdf(doc);
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(pdf.length).toBeGreaterThan(1000);
  });
});
