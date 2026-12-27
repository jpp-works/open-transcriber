import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { EMAIL_DOMAIN } from "@/prisma/seed/example-company";
import { writeSeed } from "@/prisma/seed/write";
import type { OutgoingEmail } from "@/server/email/send";
import { SimulatedSummaryClient } from "@/server/integrations/anthropic/simulated";
import type { PersonalInput, SummaryInput } from "@/server/integrations/anthropic/types";
import type { VersionDecision } from "@/server/meetings/versions";
import { resetTestDb, testDb } from "@/tests/integration/db";

// "Name Surname": Teams sends "Surname, Name". "Name Surname" is shown on screen, in the export,
// email, search, "For me" and in what goes to the AI. The original name stays stored.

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

const { loadMeetingDetail } = await import("@/server/data/meeting-detail");
const { searchHistory } = await import("@/server/data/history");
const { scopeToCompany } = await import("@/server/data/scoped");
const { buildExport } = await import("@/server/exports/document");
const { toMarkdown } = await import("@/server/exports/formats");
const { saveSummaryEditAction } = await import("@/server/actions/summary");
const { emailMeeting } = await import("./share-email");
const { generatePersonalSummary } = await import("./personal");
const { generateSummary } = await import("./summary");

const NOW = new Date("2026-11-12T15:00:00Z");
const now = () => NOW;

let companyId: string;
let joana: string;
let marta: string;
let meetingId: string;
const claude = new (class extends SimulatedSummaryClient {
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
})();

const asJoana = () => asMember(joana, "USER");
const asMember = (memberId: string, role: "USER" | "ADMIN") => {
  mocks.ctx = {
    kind: "member",
    role,
    memberId,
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
};
const db = () => scopeToCompany(testDb, companyId);
const currentDecisions = async () =>
  (
    await testDb.summaryVersion.findFirstOrThrow({
      where: { meetingId },
      orderBy: { number: "desc" },
    })
  ).decisions as VersionDecision[];

beforeAll(async () => {
  await resetTestDb();
  ({ exampleId: companyId } = await writeSeed(
    testDb,
    { regular: "x", temporary: "y" },
    "d@x.test",
  ));
  joana = (
    await testDb.member.findFirstOrThrow({
      where: { companyId, user: { email: `joana.faria@${EMAIL_DOMAIN}` } },
    })
  ).id;
  marta = (
    await testDb.member.findFirstOrThrow({
      where: { companyId, user: { email: `marta.silva@${EMAIL_DOMAIN}` } },
    })
  ).id;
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
  // As they come from Teams: without an email and as "Surname, Name". Marta is a colleague.
  await testDb.meetingParticipant.createMany({
    data: [
      { companyId, meetingId, name: "Barros, Alda Isabel" },
      { companyId, meetingId, name: "Silva, Marta" },
    ],
  });
  await testDb.transcriptSegment.createMany({
    data: [
      ["Barros, Alda Isabel", "Bom dia. Fica decidido que o equipamento chega na segunda."],
      ["Silva, Marta", "Combinado, eu confirmo o equipamento com o fornecedor."],
    ].map(([speaker, text], position) => ({
      companyId,
      meetingId,
      position,
      speaker: speaker!,
      startMs: 2000 + position * 7000,
      endMs: 8000 + position * 7000,
      text: text!,
    })),
  });
  // The (simulated) summary stores the decisions with the original speaker.
  expect(await generateSummary({ db: testDb, claude, now }, meetingId)).toBe("done");
  await generatePersonalSummary(
    { db: testDb, claude, now },
    { companyId, memberId: marta, meetingId, language: "pt" },
  );
}, 120_000);

afterAll(async () => {
  await testDb.$disconnect();
});

describe('"Surname, Name" names are shown as "Name Surname"', () => {
  it("the original name stays stored in the transcript, participants and decisions", async () => {
    const speakers = await testDb.transcriptSegment.findMany({
      where: { meetingId },
      select: { speaker: true },
    });
    expect(speakers.map((s) => s.speaker)).toEqual(["Barros, Alda Isabel", "Silva, Marta"]);
    const participants = await testDb.meetingParticipant.findMany({ where: { meetingId } });
    expect(participants.map((p) => p.name).sort()).toEqual(["Barros, Alda Isabel", "Silva, Marta"]);
    const personal = await testDb.personalSummary.findFirstOrThrow({ where: { meetingId } });
    const mentions = (personal.content as { mentions: { speaker: string }[] }).mentions;
    expect(mentions.map((m) => m.speaker)).toEqual(["Silva, Marta"]);
    const decisions = await currentDecisions();
    expect(decisions.length).toBeGreaterThan(0);
    expect(decisions.every((d) => d.speaker === null || d.speaker.includes(","))).toBe(true);
  });

  it('in the meeting: participants, speakers, who decided and the "For me" quotes', async () => {
    const detail = (await loadMeetingDetail(db(), asJoana(), meetingId))!;
    const names = detail.participants.map((p) => p.name);
    expect(names).toEqual(expect.arrayContaining(["Alda Isabel Barros", "Marta Silva"]));
    expect(names.some((n) => n.includes(","))).toBe(false);
    expect(detail.segments.map((s) => s.speaker)).toEqual(["Alda Isabel Barros", "Marta Silva"]);
    const decided = detail.versions[0]!.decisions.map((d) => d.speaker).filter(Boolean);
    expect(decided.length).toBeGreaterThan(0);
    expect(decided.every((s) => !s!.includes(","))).toBe(true);
    // "For me" belongs to Marta (Admin, sees the meeting).
    const hers = (await loadMeetingDetail(db(), asMember(marta, "ADMIN"), meetingId))!;
    expect(hers.personal!.content.mentions.map((m) => m.speaker)).toEqual(["Marta Silva"]);
  });

  it("in the export: participants, speakers and who decided", async () => {
    const md = toMarkdown(
      await buildExport(db(), meetingId, {
        locale: "pt",
        timeZone: "Europe/Lisbon",
        transcript: true,
      }),
    );
    expect(md).toContain("Alda Isabel Barros");
    expect(md).toContain("Marta Silva");
    expect(md).not.toContain("Barros, Alda Isabel");
    expect(md).not.toContain("Silva, Marta");
  });

  it('in the export, participants are separated by " · ", colleagues first and by name', async () => {
    const other = await testDb.meeting.create({
      data: {
        id: randomUUID(),
        companyId,
        title: "Visita à obra",
        platform: "TEAMS",
        meetingUrl: `https://teams.microsoft.com/l/meetup-join/${randomUUID()}`,
        sentById: joana,
        status: "READY",
        startAt: NOW,
      },
    });
    await testDb.meetingParticipant.createMany({
      data: [
        { companyId, meetingId: other.id, name: "Barros, Zé" },
        { companyId, meetingId: other.id, name: "Silva, Ana" },
        { companyId, meetingId: other.id, name: "Marta Silva", memberId: marta },
      ],
    });
    const md = toMarkdown(
      await buildExport(db(), other.id, {
        locale: "pt",
        timeZone: "Europe/Lisbon",
        transcript: false,
      }),
    );
    expect(md).toContain("Participantes: Marta Silva · Ana Silva · Zé Barros");
  });

  it("in the sharing email: who decided and the transcript", async () => {
    mocks.emails.length = 0;
    await emailMeeting({
      companyId,
      meetingId,
      emails: ["cliente@exemplo.test"],
      include: { summary: true, tasks: false, transcript: true },
      sharer: { memberId: joana, name: "Joana Faria", email: `joana.faria@${EMAIL_DOMAIN}` },
      locale: "pt",
      timeZone: "Europe/Lisbon",
    });
    const email = mocks.emails[0]!;
    const all = `${email.text}\n${email.attachments![0]!.content}`;
    expect(all).toContain("Alda Isabel Barros");
    expect(all).not.toContain("Barros, Alda Isabel");
    expect(all).not.toContain("Silva, Marta");
  });

  it("in the History search, who spoke", async () => {
    const [result] = await searchHistory(
      db(),
      asJoana(),
      { project: null, days: null, whose: "all" },
      "equipamento",
      NOW,
    );
    const speakers = result!.hits.filter((h) => h.source === "transcript").map((h) => h.speaker);
    expect(speakers).toEqual(["Alda Isabel Barros", "Marta Silva"]);
  });

  it('the AI receives the speakers as "Name Surname", in the summary and in "For me"', () => {
    expect(claude.summaries[0]!.segments.map((s) => s.speaker)).toEqual([
      "Alda Isabel Barros",
      "Marta Silva",
    ]);
    expect(claude.personals[0]!.segments.map((s) => s.speaker)).toEqual([
      "Alda Isabel Barros",
      "Marta Silva",
    ]);
  });

  it("the AI's list of colleagues keeps their names as stored", () => {
    // Marta Silva is a colleague, but came from Teams as "Silva, Marta" and without an email.
    expect(claude.summaries[0]!.colleagues.map((c) => c.name)).toEqual(["Joana Faria"]);
  });

  it("editing the summary does not change the original name of who decided", async () => {
    asJoana();
    const before = await currentDecisions();
    const version = await testDb.summaryVersion.findFirstOrThrow({
      where: { meetingId },
      orderBy: { number: "desc" },
    });
    const result = await saveSummaryEditAction({
      meetingId,
      baseNumber: version.number,
      text: "Texto editado à mão.",
      decisions: before.map((d, index) => ({ index, text: d.text })),
    });
    expect(result).toMatchObject({ ok: true });
    expect((await currentDecisions()).map((d) => d.speaker)).toEqual(before.map((d) => d.speaker));
  });
});
