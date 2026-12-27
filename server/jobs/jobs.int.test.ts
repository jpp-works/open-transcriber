import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EMAIL_DOMAIN, OTHER_COMPANY } from "@/prisma/seed/example-company";
import { seedDeveloper, writeSeed } from "@/prisma/seed/write";
import { resetTestDb, testDb } from "@/tests/integration/db";
import { upsertDeveloperAccount } from "./developer-account";
import { purgeDueCompanies } from "./purge-companies";

// Platform jobs: deleting closed companies and creating the developer account.

let exampleId: string;
let otherId: string;

/** How many rows a company has in each client table (to see what is left). */
async function rowsOf(companyId: string) {
  const where = { companyId };
  const counts = await Promise.all([
    testDb.member.count({ where }),
    testDb.project.count({ where }),
    testDb.projectManager.count({ where }),
    testDb.projectMember.count({ where }),
    testDb.notification.count({ where }),
    testDb.auditLog.count({ where }),
  ]);
  return counts.reduce((a, b) => a + b, 0);
}

beforeAll(async () => {
  await resetTestDb();
  ({ exampleId, otherId } = await writeSeed(
    testDb,
    { regular: "x", temporary: "y" },
    "developer@transcriber.test",
  ));
}, 120_000);

afterAll(async () => {
  await testDb.$disconnect();
});

describe("deleting closed companies", () => {
  it("only those that reached the date: data, people and sessions; the others stay", async () => {
    const later = await testDb.company.create({
      data: {
        name: "Ainda não",
        status: "CLOSING",
        deletionScheduledAt: new Date("2027-01-10T00:00:00Z"),
      },
    });
    // The other company reached its date; "Ainda não" only in a few days.
    await testDb.company.update({
      where: { id: otherId },
      data: { status: "CLOSING", deletionScheduledAt: new Date("2027-01-02T00:00:00Z") },
    });
    const otherUsers = (
      await testDb.member.findMany({ where: { companyId: otherId }, select: { userId: true } })
    ).map((m) => m.userId);
    await testDb.session.create({
      data: {
        id: "s-outra",
        token: "t-outra",
        userId: otherUsers[0]!,
        expiresAt: new Date("2027-02-01T00:00:00Z"),
      },
    });
    // A meeting whose recording is still in Recall.ai: deleted there before leaving the database.
    const sender = await testDb.member.findFirstOrThrow({ where: { companyId: otherId } });
    const meeting = await testDb.meeting.create({
      data: {
        id: "reuniao-outra",
        companyId: otherId,
        title: "Reunião Zoom",
        platform: "ZOOM",
        meetingUrl: "https://zoom.us/j/1",
        sentById: sender.id,
      },
    });
    await testDb.meetingBot.create({
      data: {
        companyId: otherId,
        meetingId: meeting.id,
        recallBotId: "bot-outra",
        sentById: sender.id,
        // Recorded recently and ended: the recording is still in Recall.ai.
        status: "READY",
        recordingStartedAt: new Date("2027-01-01T10:00:00Z"),
        endedAt: new Date("2027-01-01T11:00:00Z"),
      },
    });
    const exampleBefore = await rowsOf(exampleId);
    const removed: string[] = [];
    const recordings: string[] = [];

    const purged = await purgeDueCompanies(
      testDb,
      "2027-01-02",
      async (prefix) => {
        removed.push(prefix);
      },
      async (botId) => {
        recordings.push(botId);
      },
    );
    expect(recordings).toEqual(["bot-outra"]);

    expect(purged).toEqual([{ id: otherId, name: OTHER_COMPANY.name }]);
    expect(await testDb.company.findUnique({ where: { id: otherId } })).toBeNull();
    expect(await rowsOf(otherId)).toBe(0);
    expect(await testDb.user.count({ where: { id: { in: otherUsers } } })).toBe(0);
    expect(await testDb.session.count({ where: { id: "s-outra" } })).toBe(0);
    expect(removed).toEqual([`companies/${otherId}/`]);
    expect(
      await testDb.auditLog.findFirst({
        where: { companyId: null, entityId: otherId, action: "company.purged" },
      }),
    ).not.toBeNull();

    // The others stay untouched.
    expect(await testDb.company.findUnique({ where: { id: later.id } })).not.toBeNull();
    expect(await rowsOf(exampleId)).toBe(exampleBefore);
  });

  it("if Recall.ai fails, the company stays for the next day", async () => {
    const company = await testDb.company.create({
      data: {
        name: "Fica para amanhã",
        status: "CLOSING",
        deletionScheduledAt: new Date("2027-01-01"),
      },
    });
    const user = await testDb.user.create({
      data: { id: "u-amanha", name: "Pessoa", email: "pessoa@fica-para-amanha.test" },
    });
    const sender = await testDb.member.create({
      data: { companyId: company.id, userId: user.id, jobTitle: "" },
    });
    const meeting = await testDb.meeting.create({
      data: {
        id: "reuniao-amanha",
        companyId: company.id,
        title: "Reunião Teams",
        platform: "TEAMS",
        meetingUrl: "https://teams.microsoft.com/l/meetup-join/1",
        sentById: sender.id,
      },
    });
    await testDb.meetingBot.create({
      data: {
        companyId: company.id,
        meetingId: meeting.id,
        recallBotId: "bot-amanha",
        sentById: sender.id,
        // Recorded recently and ended: the recording is still in Recall.ai.
        status: "READY",
        recordingStartedAt: new Date("2027-01-01T10:00:00Z"),
        endedAt: new Date("2027-01-01T11:00:00Z"),
      },
    });
    expect(
      await purgeDueCompanies(testDb, "2027-01-02", undefined, async () => {
        throw new Error("Recall.ai em baixo");
      }),
    ).toEqual([]);
    expect(await testDb.company.findUnique({ where: { id: company.id } })).not.toBeNull();
    // The next day, with Recall.ai back, it is deleted.
    expect(await purgeDueCompanies(testDb, "2027-01-03")).toEqual([
      { id: company.id, name: "Fica para amanhã" },
    ]);
  });

  it("the example company has a minutes template (so the next test deletes it)", async () => {
    const project = await testDb.project.findFirstOrThrow({ where: { companyId: exampleId } });
    const member = await testDb.member.findFirstOrThrow({ where: { companyId: exampleId } });
    await testDb.projectTemplate.create({
      data: {
        companyId: exampleId,
        projectId: project.id,
        name: "Ata.docx",
        sizeBytes: 1000,
        storageKey: `companies/${exampleId}/projects/${project.id}/ata.docx`,
        fields: ["resumo"],
        createdById: member.id,
      },
    });
    expect(await testDb.projectTemplate.count({ where: { companyId: exampleId } })).toBe(1);
  });

  it("the example company, with projects and notifications, is deleted completely", async () => {
    await testDb.company.update({
      where: { id: exampleId },
      data: { status: "CLOSING", deletionScheduledAt: new Date("2027-01-02T00:00:00Z") },
    });
    expect(await rowsOf(exampleId)).toBeGreaterThan(0);
    expect(await purgeDueCompanies(testDb, "2027-01-02")).toHaveLength(1);
    expect(await rowsOf(exampleId)).toBe(0);
    expect(await testDb.user.count({ where: { email: `rui.almeida@${EMAIL_DOMAIN}` } })).toBe(0);
  });

  it("the minutes template went with the company", async () => {
    expect(await testDb.projectTemplate.count({ where: { companyId: exampleId } })).toBe(0);
  });

  it("no company table is left undeleted", async () => {
    // If someone adds a table with companyId and forgets to put it in delete-company.ts, the
    // deletion fails on the key (Restrict) and this test catches it.
    const tables = await testDb.$queryRaw<{ table_name: string }[]>`
      select table_name from information_schema.columns
      where table_schema = 'public' and column_name = 'companyId'`;
    const counted = [
      "Member",
      "Project",
      "ProjectManager",
      "ProjectMember",
      "Notification",
      "AuditLog",
      "Meeting",
      "MeetingBot",
      "MeetingParticipant",
      "ParticipantAlias",
      "TranscriptSegment",
      "SummaryVersion",
      "Decision",
      "Task",
      "MeetingShare",
      "EmailShare",
      "CompanySettings",
      "CalendarConnection",
      "CalendarEvent",
      "PersonalSummary",
      "SharingRule",
      "SharingRulePerson",
      "ProjectDocument",
      "ProjectBrief",
      "ProjectTemplate",
    ];
    expect(tables.map((t) => t.table_name).sort()).toEqual(counted.sort());
  });
});

describe("developer account", () => {
  it("creates with a temporary password and, the second time, resets it and ends the sessions", async () => {
    const created = await upsertDeveloperAccount(testDb, {
      email: " Dev@Plataforma.test ",
      name: "Developer Exemplo",
    });
    expect(created).toMatchObject({ ok: true, created: true });
    const user = await testDb.user.findUniqueOrThrow({
      where: { email: "dev@plataforma.test" },
      include: { accounts: true },
    });
    expect(user).toMatchObject({
      name: "Developer Exemplo",
      isDeveloper: true,
      mustChangePassword: true,
      emailVerified: true,
    });
    expect(user.accounts).toHaveLength(1);

    await testDb.session.create({
      data: { id: "s-dev", token: "t-dev", userId: user.id, expiresAt: new Date("2027-02-01") },
    });
    const again = await upsertDeveloperAccount(testDb, {
      email: "dev@plataforma.test",
      name: "Developer Exemplo",
    });
    expect(again).toMatchObject({ ok: true, created: false });
    expect((again as { temporaryPassword: string }).temporaryPassword).not.toBe(
      (created as { temporaryPassword: string }).temporaryPassword,
    );
    expect(await testDb.session.count({ where: { userId: user.id } })).toBe(0);
    expect(await testDb.account.count({ where: { userId: user.id } })).toBe(1);
  });

  it("the email of someone in a company is not accepted", async () => {
    await resetTestDb();
    await writeSeed(testDb, { regular: "x", temporary: "y" }, "developer@transcriber.test");
    expect(
      await upsertDeveloperAccount(testDb, { email: `marta.silva@${EMAIL_DOMAIN}`, name: "X" }),
    ).toEqual({ ok: false, error: "memberEmail" });
    await testDb.$transaction((tx) => seedDeveloper(tx, "outro.dev@plataforma.test", "x"));
    expect(
      await upsertDeveloperAccount(testDb, { email: "outro.dev@plataforma.test", name: "Y" }),
    ).toMatchObject({ ok: true, created: false });
  });
});
