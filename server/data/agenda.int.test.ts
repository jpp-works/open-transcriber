import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { EMAIL_DOMAIN } from "@/prisma/seed/example-company";
import { writeSeed } from "@/prisma/seed/write";
import type { MemberCtx } from "@/server/auth/context";
import { SimulatedRecallClient } from "@/server/integrations/recall/simulated";
import { resetTestDb, testDb } from "@/tests/integration/db";
import { scopeToCompany } from "./scoped";

// Calendar: who sees and chooses the project of a meeting scheduled from the calendar.

vi.mock("@/server/data/db", async () => {
  const { testDb } = await import("@/tests/integration/db");
  return { prisma: testDb };
});
const { connectCalendar } = await import("@/server/calendars/connect");
const { loadAgendaWeek } = await import("./agenda");

const NOW = new Date("2026-11-16T07:00:00Z");
const now = () => NOW;
const calendar = new SimulatedRecallClient({ deliver: async () => {}, autoplay: false, now });
const TITLE = "Retrospetiva da equipa";

let companyId: string;
let otherId: string;
let aurora: { id: string; code: string; name: string };
let meetingId: string;
const member = new Map<string, string>();

const connect = (key: string) =>
  connectCalendar(
    { db: testDb, calendar, now },
    {
      companyId,
      memberId: member.get(key)!,
      connectedById: member.get(key)!,
      platform: "MICROSOFT",
      refreshToken: "x",
      clientId: "x",
      clientSecret: "x",
      email: `${key}@${EMAIL_DOMAIN}`,
    },
  );

/** The retrospective in this person's Calendar. */
async function seenBy(
  key: string,
  role: MemberCtx["role"],
  managed: string[] = [],
  company = companyId,
) {
  const ctx = {
    kind: "member",
    role,
    memberId: member.get(key),
    companyId: company,
    companyTimeZone: "Europe/Lisbon",
    managedProjectIds: new Set(managed),
  } as unknown as MemberCtx;
  const items = await loadAgendaWeek(scopeToCompany(testDb, company), ctx, "2026-11-16", NOW);
  return items.find((i) => i.title === TITLE);
}

beforeAll(async () => {
  await resetTestDb();
  ({ exampleId: companyId, otherId } = await writeSeed(
    testDb,
    { regular: "x", temporary: "y" },
    "d@x.test",
  ));
  for (const m of await testDb.member.findMany({ include: { user: true } })) {
    member.set(m.user.email.split("@")[0]!, m.id);
  }
  member.set("paulo", (await testDb.member.findFirstOrThrow({ where: { companyId: otherId } })).id);
  aurora = await testDb.project.findFirstOrThrow({
    where: { companyId, code: "2026-014" },
    select: { id: true, code: true, name: true },
  });
  // Joana connects first: she is the one sending the assistant. Tiago has the same event.
  await connect("joana.faria");
  await connect("tiago.moreira");
  const meeting = await testDb.meeting.findFirstOrThrow({ where: { companyId, title: TITLE } });
  meetingId = meeting.id;
}, 120_000);

afterAll(async () => {
  await testDb.$disconnect();
});

describe("project in the Calendar", () => {
  it("whoever sent the assistant chooses; still without a project", async () => {
    expect(await seenBy("joana.faria", "USER")).toMatchObject({
      meetingId,
      canCancel: true,
      project: null,
      projectChoice: "present",
    });
  });

  it("with a project: whoever sent it and the admin see it; so does the project's PM, with their own list", async () => {
    await testDb.meeting.update({ where: { id: meetingId }, data: { projectId: aurora.id } });
    expect(await seenBy("joana.faria", "USER")).toMatchObject({
      project: aurora,
      projectChoice: "present",
    });
    expect(await seenBy("rui.almeida", "ADMIN")).toMatchObject({
      project: aurora,
      projectChoice: "managed",
    });
    expect(await seenBy("marta.silva", "PM", [aurora.id])).toMatchObject({
      project: aurora,
      projectChoice: "managed",
    });
  });

  it("anyone who only has the same event in their calendar cannot choose or see the project", async () => {
    expect(await seenBy("tiago.moreira", "USER")).toMatchObject({
      meetingId,
      canCancel: false,
      canOpen: false,
      project: null,
      projectChoice: null,
    });
  });

  it("once started, it can no longer be chosen in the Calendar", async () => {
    await testDb.meeting.update({ where: { id: meetingId }, data: { status: "RECORDING" } });
    expect(await seenBy("joana.faria", "USER")).toMatchObject({
      project: null,
      projectChoice: null,
    });
    await testDb.meeting.update({ where: { id: meetingId }, data: { status: "SCHEDULED" } });
  });

  it("another company does not see the meeting, not even its admin", async () => {
    expect(await seenBy("paulo", "ADMIN", [], otherId)).toBeUndefined();
  });
});
