import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { EMAIL_DOMAIN } from "@/prisma/seed/example-company";
import { writeSeed } from "@/prisma/seed/write";
import type { VersionNote } from "@/server/meetings/versions";
import { resetTestDb, testDb } from "@/tests/integration/db";

// Summary notes: each person edits and removes their own; the admin and the project's PM remove
// other people's, but do not edit them. Every change creates a new version; the previous ones stay
// as they were.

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
vi.mock("@/server/notifications/email-warning", () => ({ warnByEmail: () => {} }));
vi.mock("@/server/meetings/summary-runner", () => ({ scheduleSummary: () => {} }));

const { editNoteAction, removeNoteAction } = await import("./summary");
const { loadMeetingDetail } = await import("@/server/data/meeting-detail");
const { scopeToCompany } = await import("@/server/data/scoped");

let companyId: string;
let aurora: string;
let portal: string;
const member = new Map<string, string>();

function as(key: string, role: "USER" | "PM" | "ADMIN", managed: string[] = []) {
  mocks.ctx = {
    kind: "member",
    role,
    memberId: member.get(key),
    userId: `user-${key}`,
    companyId,
    companyName: "Empresa",
    companyTimeZone: "Europe/Lisbon",
    name: key,
    email: `${key}@${EMAIL_DOMAIN}`,
    locale: "pt",
    managedProjectIds: new Set(managed),
  };
  return mocks.ctx as never;
}

/**
 * A meeting of the Aurora project (PM: Marta Silva) that Joana sent the assistant to, with Inês
 * and Sofia (another project's PM) present and Tiago receiving it as shared. Version 1 with two
 * notes: 0 by Inês, 1 by Joana.
 */
async function meetingWithNotes() {
  const meetingId = (
    await testDb.meeting.create({
      data: {
        id: randomUUID(),
        companyId,
        projectId: aurora,
        title: "Revisão da proposta",
        platform: "TEAMS",
        meetingUrl: `https://teams.microsoft.com/l/meetup-join/${randomUUID()}`,
        sentById: member.get("joana.faria")!,
        status: "READY",
        startAt: new Date("2026-12-04T10:00:00Z"),
      },
    })
  ).id;
  await testDb.meetingParticipant.createMany({
    data: ["ines.carvalho", "sofia.rocha"].map((key) => ({
      companyId,
      meetingId,
      name: key,
      email: `${key}@${EMAIL_DOMAIN}`,
      memberId: member.get(key),
    })),
  });
  await testDb.meetingShare.create({
    data: {
      companyId,
      meetingId,
      memberId: member.get("tiago.moreira")!,
      sharedById: member.get("joana.faria")!,
      includeSummary: true,
      includeTasks: true,
      includeTranscript: true,
    },
  });
  const notes: VersionNote[] = [
    {
      text: "Nota da Inês por engano.",
      byId: member.get("ines.carvalho")!,
      at: "2026-12-04T11:00:00Z",
    },
    { text: "Nota da Joana.", byId: member.get("joana.faria")!, at: "2026-12-04T11:05:00Z" },
  ];
  await testDb.summaryVersion.create({
    data: {
      companyId,
      meetingId,
      number: 1,
      changes: [{ code: "note" }],
      paragraphs: ["A equipa reviu a proposta."],
      decisions: [],
      notes,
    },
  });
  return meetingId;
}

const versions = (meetingId: string) =>
  testDb.summaryVersion.findMany({ where: { meetingId }, orderBy: { number: "asc" } });
const notesOf = (v: { notes: unknown }) => v.notes as VersionNote[];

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
  aurora = (await testDb.project.findFirstOrThrow({ where: { companyId, code: "2026-014" } })).id;
  portal = (await testDb.project.findFirstOrThrow({ where: { companyId, code: "2026-021" } })).id;
}, 120_000);

afterAll(async () => {
  await testDb.$disconnect();
});

describe("each person and their notes", () => {
  it('the note\'s author edits it: new version, marked "edited"', async () => {
    const meetingId = await meetingWithNotes();
    as("ines.carvalho", "USER");
    expect(
      await editNoteAction({ meetingId, baseNumber: 1, index: 0, text: "Nota corrigida." }),
    ).toEqual({ ok: true, number: 2 });
    const [v1, v2] = await versions(meetingId);
    expect(v2!.changes).toEqual([{ code: "noteEdited" }]);
    expect(v2!.authorId).toBe(member.get("ines.carvalho"));
    expect(notesOf(v2!)[0]).toMatchObject({ text: "Nota corrigida." });
    expect(notesOf(v2!)[0]!.editedAt).toBeTruthy();
    expect(notesOf(v2!)[1]).toEqual(notesOf(v1!)[1]);
    // The previous version stays as it was.
    expect(notesOf(v1!)[0]).toEqual(expect.objectContaining({ text: "Nota da Inês por engano." }));
    expect(notesOf(v1!)[0]!.editedAt).toBeUndefined();

    const detail = (await loadMeetingDetail(
      scopeToCompany(testDb, companyId),
      as("ines.carvalho", "USER"),
      meetingId,
    ))!;
    expect(detail.versions.at(-1)!.notes[0]).toMatchObject({
      text: "Nota corrigida.",
      edited: true,
    });
  });

  it("the note's author removes it; the note stays in the previous version", async () => {
    const meetingId = await meetingWithNotes();
    as("ines.carvalho", "USER");
    expect(await removeNoteAction({ meetingId, baseNumber: 1, index: 0 })).toEqual({
      ok: true,
      number: 2,
    });
    const [v1, v2] = await versions(meetingId);
    expect(v2!.changes).toEqual([{ code: "noteRemoved" }]);
    expect(notesOf(v2!).map((n) => n.text)).toEqual(["Nota da Joana."]);
    expect(notesOf(v1!).map((n) => n.text)).toEqual(["Nota da Inês por engano.", "Nota da Joana."]);
  });

  it("a participant cannot edit or remove someone else's note", async () => {
    const meetingId = await meetingWithNotes();
    as("ines.carvalho", "USER");
    expect(await editNoteAction({ meetingId, baseNumber: 1, index: 1, text: "Mudei." })).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(await removeNoteAction({ meetingId, baseNumber: 1, index: 1 })).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(await versions(meetingId)).toHaveLength(1);
  });

  it("anyone who only received the meeting as shared cannot touch the notes, not even their own", async () => {
    const meetingId = await meetingWithNotes();
    as("tiago.moreira", "USER");
    expect(await removeNoteAction({ meetingId, baseNumber: 1, index: 0 })).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(await versions(meetingId)).toHaveLength(1);
  });
});

describe("admin and the project's PM", () => {
  it("the admin removes someone else's note, but cannot edit it", async () => {
    const meetingId = await meetingWithNotes();
    as("rui.almeida", "ADMIN");
    expect(await editNoteAction({ meetingId, baseNumber: 1, index: 1, text: "Mudei." })).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(await removeNoteAction({ meetingId, baseNumber: 1, index: 1 })).toEqual({
      ok: true,
      number: 2,
    });
    expect(notesOf((await versions(meetingId))[1]!).map((n) => n.text)).toEqual([
      "Nota da Inês por engano.",
    ]);
  });

  it("the project's PM removes someone else's note; another project's PM cannot", async () => {
    const meetingId = await meetingWithNotes();
    // Sofia is another project's PM and was present: she counts as a participant.
    as("sofia.rocha", "PM", [portal]);
    expect(await removeNoteAction({ meetingId, baseNumber: 1, index: 0 })).toEqual({
      ok: false,
      error: "forbidden",
    });
    as("marta.silva", "PM", [aurora]);
    expect(await removeNoteAction({ meetingId, baseNumber: 1, index: 0 })).toEqual({
      ok: true,
      number: 2,
    });
  });

  it("the screen knows, note by note, what each person can do", async () => {
    const meetingId = await meetingWithNotes();
    const db = scopeToCompany(testDb, companyId);
    const flags = async (ctx: never) =>
      (await loadMeetingDetail(db, ctx, meetingId))!.versions[0]!.notes.map((n) => [
        n.canEdit,
        n.canRemove,
      ]);
    expect(await flags(as("ines.carvalho", "USER"))).toEqual([
      [true, true],
      [false, false],
    ]);
    expect(await flags(as("rui.almeida", "ADMIN"))).toEqual([
      [false, true],
      [false, true],
    ]);
    expect(await flags(as("tiago.moreira", "USER"))).toEqual([
      [false, false],
      [false, false],
    ]);
  });
});

describe("version safety", () => {
  it("if someone else saved meanwhile, removing gives a conflict and deletes nothing", async () => {
    const meetingId = await meetingWithNotes();
    as("joana.faria", "USER");
    expect(
      await editNoteAction({ meetingId, baseNumber: 1, index: 1, text: "Atualizada." }),
    ).toEqual({ ok: true, number: 2 });
    as("ines.carvalho", "USER");
    expect(await removeNoteAction({ meetingId, baseNumber: 1, index: 0 })).toEqual({
      ok: false,
      error: "conflict",
    });
    expect(await versions(meetingId)).toHaveLength(2);
  });

  it("a note that does not exist gives a conflict; the same text creates no version", async () => {
    const meetingId = await meetingWithNotes();
    as("ines.carvalho", "USER");
    expect(await removeNoteAction({ meetingId, baseNumber: 1, index: 5 })).toEqual({
      ok: false,
      error: "conflict",
    });
    expect(
      await editNoteAction({
        meetingId,
        baseNumber: 1,
        index: 0,
        text: "Nota da Inês por engano.",
      }),
    ).toEqual({ ok: false, error: "noChange" });
    expect(await versions(meetingId)).toHaveLength(1);
  });

  it("from another company, the meeting does not exist", async () => {
    const meetingId = await meetingWithNotes();
    as("ines.carvalho", "USER");
    (mocks.ctx as { companyId: string }).companyId = "outra-empresa";
    expect(await removeNoteAction({ meetingId, baseNumber: 1, index: 0 })).toEqual({
      ok: false,
      error: "notFound",
    });
    expect(await versions(meetingId)).toHaveLength(1);
  });
});
