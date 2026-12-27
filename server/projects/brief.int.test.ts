import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EMAIL_DOMAIN } from "@/prisma/seed/example-company";
import { writeSeed } from "@/prisma/seed/write";
import { SimulatedSummaryClient } from "@/server/integrations/anthropic/simulated";
import type { BriefClient, BriefInput } from "@/server/integrations/anthropic/types";
import { resetTestDb, testDb } from "@/tests/integration/db";
import {
  BRIEF_DEBOUNCE_MS,
  BRIEF_MAX_ATTEMPTS,
  BRIEF_MAX_PER_HOUR,
  BRIEF_RETRY_AFTER_MS,
  generateBrief,
  pickDocuments,
  requestBrief,
  resumeBriefs,
} from "./brief";

// Project brief: the AI writes it again on every change to the documents, with attempts as in the
// summary, and the one kept always matches the current set of documents.

const NOW = new Date("2026-12-15T15:00:00Z");
let clock = NOW.getTime();
const now = () => new Date(clock);

let companyId: string;
let joana: string;

/** A Claude that records what it was asked; it can fail or change the documents halfway. */
class RecordingClaude implements BriefClient {
  calls: BriefInput[] = [];
  constructor(
    private readonly behaviour: "ok" | "fail" = "ok",
    private readonly during?: () => Promise<void>,
  ) {}
  async brief(input: BriefInput) {
    this.calls.push(input);
    if (this.during) await this.during();
    if (this.behaviour === "fail") throw new Error("Falha simulada");
    return { text: `Cábula com ${input.documents.length} documento(s)`, model: "teste" };
  }
}

async function newProject(code: string) {
  return testDb.project.create({ data: { companyId, code, name: `Projeto ${code}` } });
}

async function addDocument(projectId: string, name: string, text: string, createdAt = now()) {
  const doc = await testDb.projectDocument.create({
    data: { companyId, projectId, kind: "TEXT", name, text, createdById: joana, createdAt },
  });
  await requestBrief(testDb, projectId, now());
  return doc;
}

const projectOf = (id: string) => testDb.project.findUniqueOrThrow({ where: { id } });
const briefsOf = (projectId: string) =>
  testDb.projectBrief.findMany({ where: { projectId }, orderBy: { number: "asc" } });

beforeAll(async () => {
  await resetTestDb();
  ({ exampleId: companyId } = await writeSeed(
    testDb,
    { regular: "x", temporary: "y" },
    "d@x.test",
  ));
  joana = (
    await testDb.member.findFirstOrThrow({
      where: { user: { email: `joana.faria@${EMAIL_DOMAIN}` } },
    })
  ).id;
}, 120_000);

afterAll(async () => {
  await testDb.$disconnect();
});

describe("project brief", () => {
  it("writes version 1 from the active documents, in the company's language", async () => {
    const project = await newProject("CB-001");
    await addDocument(project.id, "Âmbito", "Instalação do analisador Zefir 300.");
    const claude = new RecordingClaude();
    expect(await generateBrief({ db: testDb, claude, now }, project.id)).toBe("done");
    expect(claude.calls[0]).toMatchObject({
      language: "pt",
      project: { code: "CB-001", name: "Projeto CB-001" },
      documents: [{ name: "Âmbito", text: "Instalação do analisador Zefir 300." }],
    });
    const [brief] = await briefsOf(project.id);
    expect(brief).toMatchObject({ number: 1, text: "Cábula com 1 documento(s)", authorId: null });
    expect(await projectOf(project.id)).toMatchObject({ briefState: "IDLE", briefAttempts: 0 });
  });

  it("an archived document does not go in; another change makes a new version", async () => {
    const project = await newProject("CB-002");
    const old = await addDocument(project.id, "Antigo", "Texto antigo.");
    await addDocument(project.id, "Novo", "Texto novo.");
    await testDb.projectDocument.update({ where: { id: old.id }, data: { archivedAt: now() } });
    await requestBrief(testDb, project.id, now());
    const claude = new RecordingClaude();
    await generateBrief({ db: testDb, claude, now }, project.id);
    expect(claude.calls[0]!.documents.map((d) => d.name)).toEqual(["Novo"]);
    await addDocument(project.id, "Outro", "Mais texto.");
    await generateBrief({ db: testDb, claude, now }, project.id);
    expect((await briefsOf(project.id)).map((b) => b.number)).toEqual([1, 2]);
  });

  it("without active documents the new version is empty (nothing is asked of the AI)", async () => {
    const project = await newProject("CB-003");
    const doc = await addDocument(project.id, "Único", "Texto.");
    await generateBrief({ db: testDb, claude: new RecordingClaude(), now }, project.id);
    await testDb.projectDocument.update({ where: { id: doc.id }, data: { archivedAt: now() } });
    await requestBrief(testDb, project.id, now());
    const claude = new RecordingClaude();
    expect(await generateBrief({ db: testDb, claude, now }, project.id)).toBe("done");
    expect(claude.calls).toHaveLength(0);
    expect((await briefsOf(project.id)).at(-1)).toMatchObject({ number: 2, text: "" });
  });

  it("a change halfway through generation discards it; the next one uses the current documents", async () => {
    const project = await newProject("CB-004");
    await addDocument(project.id, "Primeiro", "Um.");
    const claude = new RecordingClaude("ok", async () => {
      await addDocument(project.id, "Segundo", "Dois.");
    });
    expect(await generateBrief({ db: testDb, claude, now }, project.id)).toBe("stale");
    expect(await briefsOf(project.id)).toHaveLength(0);
    expect((await projectOf(project.id)).briefState).toBe("PENDING");
    const next = new RecordingClaude();
    expect(await generateBrief({ db: testDb, claude: next, now }, project.id)).toBe("done");
    expect(next.calls[0]!.documents).toHaveLength(2);
  });

  it("failure: tries again and gives up at the 3rd attempt", async () => {
    const project = await newProject("CB-005");
    await addDocument(project.id, "Doc", "Texto.");
    const broken = new RecordingClaude("fail");
    expect(await generateBrief({ db: testDb, claude: broken, now }, project.id)).toBe("retry");
    expect((await projectOf(project.id)).briefState).toBe("PENDING");
    for (let i = 2; i < BRIEF_MAX_ATTEMPTS; i++) {
      await generateBrief({ db: testDb, claude: broken, now }, project.id);
    }
    expect(await generateBrief({ db: testDb, claude: broken, now }, project.id)).toBe("failed");
    expect(await projectOf(project.id)).toMatchObject({ briefState: "FAILED", briefAttempts: 3 });
    expect(await briefsOf(project.id)).toHaveLength(0);
  });

  it("the safety net resumes those pending for over a minute, and only the company's", async () => {
    const project = await newProject("CB-006");
    await addDocument(project.id, "Doc", "Texto.");
    const claude = new RecordingClaude();
    expect(await resumeBriefs({ db: testDb, claude, now }, companyId)).toBe(0);
    clock += BRIEF_RETRY_AFTER_MS + 1000;
    expect(await resumeBriefs({ db: testDb, claude, now }, "outra-empresa")).toBe(0);
    expect(await resumeBriefs({ db: testDb, claude, now }, companyId)).toBeGreaterThan(0);
    expect((await projectOf(project.id)).briefState).toBe("IDLE");
  });

  it("a demo company uses the simulated Claude", async () => {
    const project = await newProject("CB-007");
    await addDocument(project.id, "Doc", "Texto de demonstração.");
    await testDb.company.update({ where: { id: companyId }, data: { isDemo: true } });
    try {
      const real = new RecordingClaude();
      await generateBrief(
        { db: testDb, claude: real, demoClaude: new SimulatedSummaryClient(), now },
        project.id,
      );
      expect(real.calls).toHaveLength(0);
      expect((await briefsOf(project.id))[0]!.text).toContain("CB-007");
    } finally {
      await testDb.company.update({ where: { id: companyId }, data: { isDemo: false } });
    }
  });
});

describe("which documents go to the AI", () => {
  it("the most recent first, up to the limit; the others stay out", () => {
    const docs = [{ text: "a".repeat(60) }, { text: "b".repeat(50) }, { text: "c".repeat(30) }];
    const { used, leftOut } = pickDocuments(docs, 100);
    expect(used).toEqual([docs[0], docs[2]]);
    expect(leftOut).toEqual([docs[1]]);
  });
});

describe("stuck brief, hourly limit and edits during generation", () => {
  it("a stuck generation is resumed; stuck on the last attempt, it gives up", async () => {
    const project = await newProject("CB-101");
    await addDocument(project.id, "Doc", "Texto.");
    const stuckAt = new Date(clock - 10 * 60_000);
    await testDb.project.update({
      where: { id: project.id },
      data: { briefState: "GENERATING", briefStateAt: stuckAt, briefAttempts: 1 },
    });
    const claude = new RecordingClaude();
    await resumeBriefs({ db: testDb, claude, now }, companyId, 50);
    expect((await projectOf(project.id)).briefState).toBe("IDLE");

    const other = await newProject("CB-102");
    await addDocument(other.id, "Doc", "Texto.");
    await testDb.project.update({
      where: { id: other.id },
      data: { briefState: "GENERATING", briefStateAt: stuckAt, briefAttempts: BRIEF_MAX_ATTEMPTS },
    });
    await resumeBriefs({ db: testDb, claude, now }, companyId, 50);
    expect((await projectOf(other.id)).briefState).toBe("FAILED");
  });

  it("above 20 AI briefs in an hour it stays pending without counting an attempt", async () => {
    const project = await newProject("CB-103");
    await addDocument(project.id, "Doc", "Texto.");
    await testDb.projectBrief.createMany({
      data: Array.from({ length: BRIEF_MAX_PER_HOUR }, (_, i) => ({
        companyId,
        projectId: project.id,
        number: i + 1,
        text: "old",
        sourceIds: [],
        leftOutIds: [],
        createdAt: now(),
      })),
    });
    const claude = new RecordingClaude();
    expect(await generateBrief({ db: testDb, claude, now }, project.id)).toBe("throttled");
    expect(claude.calls).toHaveLength(0);
    expect(await projectOf(project.id)).toMatchObject({ briefState: "PENDING", briefAttempts: 0 });
  });

  it("consecutive changes: only the last one reaches the AI", async () => {
    const project = await newProject("CB-104");
    await addDocument(project.id, "Doc", "Texto.");
    // Pending for 3 s: still within the wait.
    expect(
      await generateBrief(
        { db: testDb, claude: new RecordingClaude(), now: () => new Date(clock + 3000) },
        project.id,
        BRIEF_DEBOUNCE_MS,
      ),
    ).toBe("skipped");
    expect(
      await generateBrief(
        { db: testDb, claude: new RecordingClaude(), now: () => new Date(clock + 11_000) },
        project.id,
        BRIEF_DEBOUNCE_MS,
      ),
    ).toBe("done");
  });

  it("an edit made during generation is not lost: the AI's goes on top, as a new version", async () => {
    const project = await newProject("CB-105");
    await addDocument(project.id, "Doc", "Texto.");
    const claude = new RecordingClaude("ok", async () => {
      await testDb.projectBrief.create({
        data: {
          companyId,
          projectId: project.id,
          number: 1,
          text: "Edição da Joana",
          sourceIds: [],
          leftOutIds: [],
          authorId: joana,
        },
      });
    });
    expect(await generateBrief({ db: testDb, claude, now }, project.id)).toBe("done");
    expect((await briefsOf(project.id)).map((b) => [b.number, b.text])).toEqual([
      [1, "Edição da Joana"],
      [2, "Cábula com 1 documento(s)"],
    ]);
  });
});
