import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { writeSeed } from "@/prisma/seed/write";
import type { MemberCtx } from "@/server/auth/context";
import { resetTestDb, testDb } from "@/tests/integration/db";
import { excerpt, loadHistory, searchHistory } from "./history";
import { scopeToCompany } from "./scoped";

// History: filters, exact word search ignoring accents and case, what each person can see (shared
// parts) and isolation between companies.

const NOW = new Date("2026-11-13T12:00:00Z");
let companyId: string;
let otherId: string;
const member = new Map<string, string>();
let aurora: string;

const ctxOf = (
  key: string,
  role: "USER" | "PM" | "ADMIN",
  managed: string[] = [],
  company = companyId,
) =>
  ({
    kind: "member",
    role,
    memberId: member.get(key)!,
    companyId: company,
    companyTimeZone: "Europe/Lisbon",
    managedProjectIds: new Set(managed),
  }) as unknown as MemberCtx;

async function meeting(data: {
  title: string;
  daysAgo: number;
  sentBy: string;
  projectId?: string | null;
  lines?: string[];
  summary?: string[];
  status?: "READY" | "FAILED";
  company?: string;
}) {
  const company = data.company ?? companyId;
  const m = await testDb.meeting.create({
    data: {
      id: randomUUID(),
      companyId: company,
      title: data.title,
      platform: "TEAMS",
      meetingUrl: `https://teams.microsoft.com/l/meetup-join/${randomUUID()}`,
      sentById: member.get(data.sentBy)!,
      projectId: data.projectId ?? null,
      status: data.status ?? "READY",
      startAt: new Date(NOW.getTime() - data.daysAgo * 86_400_000),
      recordedSeconds: 1800,
    },
  });
  for (const [position, text] of (data.lines ?? []).entries()) {
    await testDb.transcriptSegment.create({
      data: {
        companyId: company,
        meetingId: m.id,
        position,
        speaker: "Rui Almeida",
        startMs: 1000 * (position + 1),
        endMs: 2000 * (position + 1),
        text,
      },
    });
  }
  if (data.summary) {
    await testDb.summaryVersion.create({
      data: {
        companyId: company,
        meetingId: m.id,
        number: 1,
        changes: [],
        paragraphs: data.summary,
        decisions: [
          {
            text: "A formação fica num orçamento à parte.",
            speaker: null,
            startMs: null,
            origin: "AI",
            byId: null,
          },
        ],
      },
    });
  }
  return m.id;
}

let norte: string;
let antiga: string;

beforeAll(async () => {
  await resetTestDb();
  ({ exampleId: companyId, otherId } = await writeSeed(
    testDb,
    { regular: "x", temporary: "y" },
    "d@x.test",
  ));
  for (const m of await testDb.member.findMany({ include: { user: true } }))
    member.set(m.user.email.split("@")[0]!, m.id);
  member.set("paulo", (await testDb.member.findFirstOrThrow({ where: { companyId: otherId } })).id);
  aurora = (await testDb.project.findFirstOrThrow({ where: { companyId, code: "2026-014" } })).id;
  norte = await meeting({
    title: "Revisão de proposta — cliente Norte",
    daysAgo: 1,
    sentBy: "joana.faria",
    projectId: aurora,
    lines: [
      "Só pedíamos que a FORMAÇÃO viesse à parte.",
      "As formações seguem depois.",
      "Bom dia.",
    ],
    summary: ["O cliente aceita o âmbito; a formação passa a orçamento separado."],
  });
  antiga = await meeting({
    title: "Formação interna",
    daysAgo: 20,
    sentBy: "joana.faria",
    lines: ["Plano de formação."],
  });
  await meeting({ title: "Chamada falhada", daysAgo: 2, sentBy: "joana.faria", status: "FAILED" });
  await meeting({
    title: "Formação noutra empresa",
    daysAgo: 1,
    sentBy: "paulo",
    company: otherId,
    lines: ["formação"],
  });
  await testDb.task.createMany({
    data: [
      {
        companyId,
        meetingId: norte,
        text: "a",
        ownerId: member.get("joana.faria")!,
        status: "DONE",
      },
      { companyId, meetingId: norte, text: "b", ownerId: member.get("joana.faria")! },
    ],
  });
}, 120_000);

afterAll(async () => {
  await testDb.$disconnect();
});

const db = () => scopeToCompany(testDb, companyId);

describe("list", () => {
  it("filters by period, project and whose; counts the open tasks", async () => {
    const joana = ctxOf("joana.faria", "USER");
    const week = await loadHistory(db(), joana, { project: null, days: 7, whose: "all" }, NOW);
    expect(week.map((m) => m.title)).toEqual([
      "Revisão de proposta — cliente Norte",
      "Chamada falhada",
    ]);
    expect(week[0]).toMatchObject({
      tasks: { open: 1, total: 2 },
      project: { code: "2026-014" },
      recordedMinutes: 30,
    });
    expect(
      (await loadHistory(db(), joana, { project: null, days: null, whose: "all" }, NOW)).length,
    ).toBe(3);
    expect(
      (await loadHistory(db(), joana, { project: "none", days: null, whose: "all" }, NOW)).map(
        (m) => m.title,
      ),
    ).toEqual(["Chamada falhada", "Formação interna"]);
    // Tiago was in none of them; shared with him, it appears under "Shared with me".
    const tiago = ctxOf("tiago.moreira", "USER");
    expect(
      await loadHistory(db(), tiago, { project: null, days: null, whose: "all" }, NOW),
    ).toHaveLength(0);
    await testDb.meetingShare.create({
      data: {
        companyId,
        meetingId: norte,
        memberId: member.get("tiago.moreira")!,
        sharedById: member.get("joana.faria")!,
        includeSummary: true,
        includeTasks: false,
        includeTranscript: false,
      },
    });
    const shared = await loadHistory(
      db(),
      tiago,
      { project: null, days: null, whose: "shared" },
      NOW,
    );
    expect(shared).toMatchObject([
      { title: "Revisão de proposta — cliente Norte", sharedBy: "Joana Faria", tasks: null },
    ]);
  });
});

describe("search", () => {
  it("finds the exact word ignoring accents and case, in titles, summaries and transcripts", async () => {
    const joana = ctxOf("joana.faria", "USER");
    const results = await searchHistory(
      db(),
      joana,
      { project: null, days: null, whose: "all" },
      "formacao",
      NOW,
    );
    expect(results.map((r) => r.title)).toEqual([
      "Revisão de proposta — cliente Norte",
      "Formação interna",
    ]);
    const norteHits = results[0]!.hits;
    // "formações" is not the exact word.
    expect(norteHits.map((h) => [h.source, h.speaker, h.startMs])).toEqual([
      ["summary", null, null],
      ["summary", null, null],
      ["transcript", "Rui Almeida", 1000],
    ]);
    expect(results[1]!.hits[0]).toMatchObject({ source: "title", text: "Formação interna" });
    // Another company never appears.
    expect(results.some((r) => r.title.includes("noutra empresa"))).toBe(false);
  });

  it("anyone it was shared with only finds what was included for them", async () => {
    const tiago = ctxOf("tiago.moreira", "USER");
    const results = await searchHistory(
      db(),
      tiago,
      { project: null, days: null, whose: "all" },
      "Formação",
      NOW,
    );
    expect(results.flatMap((r) => r.hits.map((h) => h.source))).toEqual(["summary", "summary"]);
  });

  it("the admin sees all; special characters do not break the search", async () => {
    const rui = ctxOf("rui.almeida", "ADMIN");
    expect(
      (
        await searchHistory(
          db(),
          rui,
          { project: null, days: null, whose: "all" },
          "plano de formação",
          NOW,
        )
      ).map((r) => r.id),
    ).toEqual([antiga]);
    expect(
      await searchHistory(db(), rui, { project: null, days: null, whose: "all" }, "a.*(", NOW),
    ).toEqual([]);
  });

  it("excerpt around the word", () => {
    const text = `${"x ".repeat(80)}formação${" y".repeat(80)}`;
    const cut = excerpt(text, "formacao");
    expect(cut.startsWith("…")).toBe(true);
    expect(cut.endsWith("…")).toBe(true);
    expect(cut).toContain("formação");
  });
});
