import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { writeSeed } from "@/prisma/seed/write";
import type { MemberCtx } from "@/server/auth/context";
import type { OutgoingEmail } from "@/server/email/send";
import { SimulatedSummaryClient } from "@/server/integrations/anthropic/simulated";
import type { PersonalInput, SummaryInput } from "@/server/integrations/anthropic/types";
import { resetTestDb, testDb } from "@/tests/integration/db";

// Segment order: when two people speak at the same time, Recall.ai delivers the segments out of
// order. They appear by start time everywhere, and each segment's number does not change.

const mocks = vi.hoisted(() => ({ emails: [] as OutgoingEmail[] }));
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

const { loadMeetingDetail } = await import("@/server/data/meeting-detail");
const { searchHistory } = await import("@/server/data/history");
const { scopeToCompany } = await import("@/server/data/scoped");
const { buildExport } = await import("@/server/exports/document");
const { toMarkdown } = await import("@/server/exports/formats");
const { emailMeeting } = await import("./share-email");
const { generatePersonalSummary } = await import("./personal");
const { generateSummary } = await import("./summary");

const NOW = new Date("2026-11-12T15:00:00Z");
const now = () => NOW;

let companyId: string;
let joana: string;
let meetingId: string;

// As Recall.ai delivered them (position): Carla's interruption (04:36) comes before Marta's long
// utterance, which started at 04:21.
const SEGMENTS = [
  {
    position: 0,
    speaker: "Marta Silva",
    startMs: 240_000,
    endMs: 255_000,
    text: "Primeiro ponto: o orçamento.",
  },
  {
    position: 1,
    speaker: "Carla Nunes",
    startMs: 276_000,
    endMs: 278_000,
    text: "Orçamento aprovado?",
  },
  {
    position: 2,
    speaker: "Marta Silva",
    startMs: 261_000,
    endMs: 277_000,
    text: "O orçamento fica como estava.",
  },
  {
    position: 3,
    speaker: "Carla Nunes",
    startMs: 290_000,
    endMs: 295_000,
    text: "Então avançamos com o orçamento.",
  },
];
// By start time.
const BY_TIME = [0, 2, 1, 3];

/** A simulated Claude that stores what it was asked. */
class RecordingClaude extends SimulatedSummaryClient {
  summaries: SummaryInput[] = [];
  personals: PersonalInput[] = [];
  override async summarize(input: SummaryInput) {
    this.summaries.push(input);
    return super.summarize(input);
  }
  override async personal(input: PersonalInput) {
    this.personals.push(input);
    return super.personal(input);
  }
}

const ctxOfJoana = () =>
  ({
    kind: "member",
    role: "USER",
    memberId: joana,
    companyId,
    companyTimeZone: "Europe/Lisbon",
    managedProjectIds: new Set<string>(),
  }) as unknown as MemberCtx;

beforeAll(async () => {
  await resetTestDb();
  ({ exampleId: companyId } = await writeSeed(
    testDb,
    { regular: "x", temporary: "y" },
    "d@x.test",
  ));
  joana = (
    await testDb.member.findFirstOrThrow({
      where: { companyId, user: { email: { startsWith: "joana.faria@" } } },
    })
  ).id;
  meetingId = (
    await testDb.meeting.create({
      data: {
        id: randomUUID(),
        companyId,
        title: "Ponto de situação",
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
  await testDb.transcriptSegment.createMany({
    data: SEGMENTS.map((s) => ({ ...s, companyId, meetingId })),
  });
}, 120_000);

afterAll(async () => {
  await testDb.$disconnect();
});

describe("segment order by start time", () => {
  it("the summary receives the transcript by time, with the segments' original numbers", async () => {
    const claude = new RecordingClaude();
    expect(await generateSummary({ db: testDb, claude, now }, meetingId)).toBe("done");
    expect(claude.summaries[0]!.segments.map((s) => s.position)).toEqual(BY_TIME);
  });

  it("the meeting's Transcript shows the segments by time", async () => {
    const detail = await loadMeetingDetail(
      scopeToCompany(testDb, companyId),
      ctxOfJoana(),
      meetingId,
    );
    expect(detail!.segments.map((s) => s.position)).toEqual(BY_TIME);
  });

  it("the History search shows a meeting's results by time", async () => {
    const [result] = await searchHistory(
      scopeToCompany(testDb, companyId),
      ctxOfJoana(),
      { project: null, days: null, whose: "all" },
      "orcamento",
      NOW,
    );
    const times = result!.hits.filter((h) => h.source === "transcript").map((h) => h.startMs);
    expect(times).toEqual(BY_TIME.map((p) => SEGMENTS[p]!.startMs));
  });

  it("the export with the transcript follows the time", async () => {
    const md = toMarkdown(
      await buildExport(scopeToCompany(testDb, companyId), meetingId, {
        locale: "pt",
        timeZone: "Europe/Lisbon",
        transcript: true,
      }),
    );
    const order = BY_TIME.map((p) => md.indexOf(SEGMENTS[p]!.text));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("the sharing email with the transcript follows the time", async () => {
    mocks.emails.length = 0;
    await emailMeeting({
      companyId,
      meetingId,
      emails: ["cliente@exemplo.test"],
      include: { summary: true, tasks: false, transcript: true },
      sharer: { memberId: joana, name: "Joana Faria", email: "joana@exemplo.test" },
      locale: "pt",
      timeZone: "Europe/Lisbon",
    });
    // The transcript goes as an attachment (.txt).
    const text = mocks.emails[0]!.attachments![0]!.content;
    const order = BY_TIME.map((p) => text.indexOf(SEGMENTS[p]!.text));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('"For me" receives the transcript by time', async () => {
    const claude = new RecordingClaude();
    await generatePersonalSummary(
      { db: testDb, claude, now },
      { companyId, memberId: joana, meetingId, language: "pt" },
    );
    expect(claude.personals[0]!.segments.map((s) => s.position)).toEqual(BY_TIME);
  });
});
