import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { EMAIL_DOMAIN, OTHER_COMPANY } from "@/prisma/seed/example-company";
import { writeSeed } from "@/prisma/seed/write";
import { loadCtxForUser, type MemberCtx } from "@/server/auth/context";
import { templateDocx, textOf } from "@/tests/fixtures/templates";
import { resetTestDb, testDb } from "@/tests/integration/db";

// Exporting with the project's minutes template: what goes into each field, who can, without a
// template, and nothing from another company.

const mocks = vi.hoisted(() => ({ ctx: null as unknown }));
vi.mock("@/server/auth/session", () => ({ getAppCtx: async () => mocks.ctx }));
vi.mock("@/server/data/db", async () => {
  const { testDb } = await import("@/tests/integration/db");
  const { scopeToCompany } = await import("@/server/data/scoped");
  return { prisma: testDb, forCompany: (id: string) => scopeToCompany(testDb, id) };
});

const { GET } = await import("@/app/api/meetings/[id]/export/route");
const { uploadTemplate, removeTemplate } = await import("@/server/projects/templates");
const { scopeToCompany } = await import("@/server/data/scoped");
const { fileStorage } = await import("@/server/storage");

let companyId: string;
let aurora: string;
let meetingId: string;
const ctx: Record<"admin" | "marta" | "joana" | "tiago" | "paulo", MemberCtx> = {} as never;

async function ctxOf(email: string) {
  const user = await testDb.user.findUniqueOrThrow({ where: { email } });
  const loaded = await loadCtxForUser(testDb, user.id);
  if (loaded?.kind !== "member") throw new Error(`no context: ${email}`);
  return loaded;
}

const exportAs = (who: MemberCtx | null, id = meetingId, formato = "ata") => {
  mocks.ctx = who;
  return GET(new Request(`http://localhost/api/meetings/${id}/export?formato=${formato}`), {
    params: Promise.resolve({ id }),
  });
};

beforeAll(async () => {
  await resetTestDb();
  let otherId: string;
  ({ exampleId: companyId, otherId } = await writeSeed(
    testDb,
    { regular: "x", temporary: "y" },
    "d@x.test",
  ));
  ctx.admin = await ctxOf(`rui.almeida@${EMAIL_DOMAIN}`);
  ctx.marta = await ctxOf(`marta.silva@${EMAIL_DOMAIN}`);
  ctx.joana = await ctxOf(`joana.faria@${EMAIL_DOMAIN}`);
  ctx.tiago = await ctxOf(`tiago.moreira@${EMAIL_DOMAIN}`);
  ctx.paulo = await ctxOf(`${OTHER_COMPANY.admin.email}@${OTHER_COMPANY.domain}`);
  void otherId;
  aurora = (await testDb.project.findFirstOrThrow({ where: { code: "2026-014", companyId } })).id;
  meetingId = (
    await testDb.meeting.create({
      data: {
        id: randomUUID(),
        companyId,
        projectId: aurora,
        title: "Revisão de proposta — cliente Norte",
        platform: "TEAMS",
        meetingUrl: "https://teams.microsoft.com/l/meetup-join/ata",
        sentById: ctx.joana.memberId,
        status: "READY",
        summaryState: "DONE",
        startAt: new Date("2026-11-09T14:00:00Z"),
        endAt: new Date("2026-11-09T15:00:00Z"),
      },
    })
  ).id;
  await testDb.meetingParticipant.createMany({
    data: [
      { companyId, meetingId, name: "Joana Faria", memberId: ctx.joana.memberId },
      { companyId, meetingId, name: "Carla Nunes", email: "carla@cliente-norte.test" },
    ],
  });
  await testDb.transcriptSegment.create({
    data: {
      companyId,
      meetingId,
      position: 0,
      speaker: "Joana Faria",
      startMs: 0,
      endMs: 5000,
      text: "Frase só da transcrição.",
    },
  });
  await testDb.summaryVersion.create({
    data: {
      companyId,
      meetingId,
      number: 1,
      changes: [{ code: "aiGenerated" }],
      paragraphs: ["A equipa reviu a proposta.", "O cliente quer a formação à parte."],
      decisions: [
        {
          text: "A formação passa a um orçamento separado.",
          speaker: "Joana Faria",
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
      ownerId: ctx.joana.memberId,
      dueDate: new Date("2026-11-13T00:00:00Z"),
    },
  });
}, 120_000);

afterAll(async () => {
  await testDb.$disconnect();
});

describe("exporting with the minutes template", () => {
  it("without a template in the project, answers that there is none", async () => {
    expect((await exportAs(ctx.joana)).status).toBe(409);
  });

  it("fills the fields with the summary, decisions and tasks; the transcript does not go in", async () => {
    const result = await uploadTemplate(
      scopeToCompany(testDb, companyId),
      fileStorage(),
      ctx.marta,
      aurora,
      {
        name: "Ata.docx",
        bytes: await templateDocx(
          [
            "{{titulo}}",
            "{{data}} {{hora}}",
            "{{cliente}}",
            "{{participantes}}",
            "{{resumo}}",
            "{{decisoes}}",
            "{{tarefas}}",
            "[{{notas}}]",
          ],
          { header: "{{projeto}}" },
        ),
      },
      new Date(),
    );
    expect(result.ok).toBe(true);
    const response = await exportAs(ctx.joana);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Disposition")).toContain(
      "2026-11-09-revisao-de-proposta-cliente-norte.docx",
    );
    const text = textOf(new Uint8Array(await response.arrayBuffer()));
    expect(text).toContain("Revisão de proposta — cliente Norte");
    expect(text).toContain("2026-014 · Projeto Aurora");
    expect(text).toContain("14:00 – 15:00");
    expect(text).toContain("Joana Faria\nCarla Nunes");
    expect(text).toContain("A equipa reviu a proposta.\n\nO cliente quer a formação à parte.");
    expect(text).toContain("1. A formação passa a um orçamento separado. (Joana Faria · 00:00:16)");
    expect(text).toContain("Enviar a proposta revista — Joana Faria · 13 nov 2026");
    expect(text).toContain("[]");
    expect(text).not.toContain("Frase só da transcrição.");
  });

  it("only those who can export: the PM and the admin yes; anyone not present, no; another company, no", async () => {
    expect((await exportAs(ctx.marta)).status).toBe(200);
    expect((await exportAs(ctx.admin)).status).toBe(200);
    expect((await exportAs(ctx.tiago)).status).toBe(404);
    expect((await exportAs(ctx.paulo)).status).toBe(404);
    expect((await exportAs(null)).status).toBe(401);
  });

  it("a title with invisible characters does not break the minutes; the download carries the protections", async () => {
    await testDb.meeting.update({
      where: { id: meetingId },
      data: { title: "Revisão\u0001 de proposta\u000b — cliente Norte" },
    });
    const response = await exportAs(ctx.joana);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Security-Policy")).toContain("sandbox");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(textOf(new Uint8Array(await response.arrayBuffer()))).toContain(
      "Revisão de proposta — cliente Norte",
    );
    await testDb.meeting.update({
      where: { id: meetingId },
      data: { title: "Revisão de proposta — cliente Norte" },
    });
  });

  it("anyone who only received the meeting as shared cannot export with the template", async () => {
    await testDb.meetingShare.create({
      data: {
        companyId,
        meetingId,
        memberId: ctx.tiago.memberId,
        sharedById: ctx.joana.memberId,
        includeSummary: true,
        includeTasks: true,
        includeTranscript: true,
      },
    });
    expect((await exportAs(ctx.tiago)).status).toBe(404);
  });

  it('asking for the transcript does not put it in the minutes; "For me" never goes in', async () => {
    await testDb.personalSummary.create({
      data: {
        companyId,
        meetingId,
        memberId: ctx.joana.memberId,
        language: "pt",
        content: { paragraph: "Texto só do Para mim.", mentions: [] },
      },
    });
    mocks.ctx = ctx.joana;
    const response = await GET(
      new Request(`http://localhost/api/meetings/${meetingId}/export?formato=ata&transcricao=1`),
      { params: Promise.resolve({ id: meetingId }) },
    );
    const text = textOf(new Uint8Array(await response.arrayBuffer()));
    expect(text).not.toContain("Frase só da transcrição.");
    expect(text).not.toContain("Texto só do Para mim.");
  });

  it("a meeting moved to a project without a template gives a clear error", async () => {
    const portal = await testDb.project.findFirstOrThrow({
      where: { code: "2026-021", companyId },
    });
    await testDb.meeting.update({ where: { id: meetingId }, data: { projectId: portal.id } });
    expect(await (await exportAs(ctx.admin)).json()).toEqual({ ok: false, error: "noTemplate" });
    await testDb.meeting.update({ where: { id: meetingId }, data: { projectId: aurora } });
  });

  it("once the template is removed, it no longer exports with it; standard Word still works", async () => {
    await removeTemplate(scopeToCompany(testDb, companyId), ctx.admin, aurora, new Date());
    expect((await exportAs(ctx.joana)).status).toBe(409);
    expect((await exportAs(ctx.joana, meetingId, "docx")).status).toBe(200);
  });
});
