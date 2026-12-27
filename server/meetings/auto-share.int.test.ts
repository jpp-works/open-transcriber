import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { EMAIL_DOMAIN } from "@/prisma/seed/example-company";
import { writeSeed } from "@/prisma/seed/write";
import type { OutgoingEmail } from "@/server/email/send";
import { SimulatedSummaryClient } from "@/server/integrations/anthropic/simulated";
import { resetTestDb, testDb } from "@/tests/integration/db";
import type { ExternalShare } from "./auto-share";

// Admin › Auto-sharing (admin only; validation) and the rules running when the summary is ready:
// who receives, with which parts, by email for external people, and only once per meeting.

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

const actions = await import("@/server/actions/sharing-rules");
const { generateSummary, requestSummary } = await import("./summary");
const { emailAutoShares } = await import("./share-email");

const NOW = new Date("2026-11-12T15:00:00Z");
const CARLA = "carla.nunes@cliente-norte.test";

let companyId: string;
let otherProjectId: string;
const member = new Map<string, string>();
const project = new Map<string, string>();
const id = (key: string) => member.get(key)!;

const as = (role: "USER" | "ADMIN") => {
  mocks.ctx = {
    kind: "member",
    role,
    memberId: id("rui.almeida"),
    userId: "u-rui",
    companyId,
    managedProjectIds: new Set(),
  };
};

const rule = (over: Record<string, unknown> = {}) => ({
  kind: "PROJECT",
  projectId: project.get("2026-014"),
  team: true,
  externals: false,
  memberIds: [] as string[],
  includeTasks: true,
  includeTranscript: false,
  ...over,
});

beforeAll(async () => {
  await resetTestDb();
  let otherId: string;
  ({ exampleId: companyId, otherId } = await writeSeed(
    testDb,
    { regular: "x", temporary: "y" },
    "d@x.test",
  ));
  for (const m of await testDb.member.findMany({ where: { companyId }, include: { user: true } })) {
    member.set(m.user.email.split("@")[0]!, m.id);
  }
  for (const p of await testDb.project.findMany({ where: { companyId } })) {
    project.set(p.code, p.id);
  }
  otherProjectId = (await testDb.project.findFirstOrThrow({ where: { companyId: otherId } })).id;
}, 120_000);

afterAll(async () => {
  await testDb.$disconnect();
});

describe("Admin › Auto-sharing", () => {
  it("admin only; without recipients, with another company's project or a deactivated person: rejected", async () => {
    as("USER");
    expect(await actions.createSharingRuleAction(rule())).toEqual({
      ok: false,
      error: "forbidden",
    });
    as("ADMIN");
    for (const bad of [
      rule({ team: false }),
      rule({ kind: "EXTERNAL", team: true }),
      rule({ projectId: otherProjectId }),
      rule({ memberIds: [id("luis.pires")] }),
      rule({ projectId: null }),
    ]) {
      expect(await actions.createSharingRuleAction(bad)).toEqual({
        ok: false,
        error: "invalidInput",
      });
    }
    expect(await testDb.sharingRule.count()).toBe(0);
  });

  it("create, edit, turn off and delete, with activity log", async () => {
    as("ADMIN");
    const created = await actions.createSharingRuleAction(
      rule({ kind: "ALL", memberIds: [id("tiago.moreira")] }),
    );
    expect(created.ok).toBe(true);
    const ruleId = created.ok ? created.id : "";
    // In rules that are not about a project, the project and team are not stored.
    expect(await testDb.sharingRule.findUniqueOrThrow({ where: { id: ruleId } })).toMatchObject({
      kind: "ALL",
      projectId: null,
      team: false,
      enabled: true,
    });
    expect(
      await actions.updateSharingRuleAction(
        ruleId,
        rule({ kind: "ALL", memberIds: [id("sofia.rocha"), id("joana.faria")] }),
      ),
    ).toEqual({ ok: true, id: ruleId });
    expect(
      (await testDb.sharingRulePerson.findMany({ where: { ruleId } }))
        .map((p) => p.memberId)
        .sort(),
    ).toEqual([id("joana.faria"), id("sofia.rocha")].sort());
    expect(await actions.setSharingRuleEnabledAction(ruleId, false)).toEqual({
      ok: true,
      id: ruleId,
    });
    expect(await actions.deleteSharingRuleAction(ruleId)).toEqual({ ok: true, id: ruleId });
    expect(await testDb.sharingRule.count()).toBe(0);
    expect(
      (
        await testDb.auditLog.findMany({
          where: { companyId, entityType: "SharingRule" },
          orderBy: [{ at: "asc" }, { id: "asc" }],
        })
      ).map((a) => a.action),
    ).toEqual([
      "sharingRule.created",
      "sharingRule.updated",
      "sharingRule.disabled",
      "sharingRule.deleted",
    ]);
    expect(await actions.deleteSharingRuleAction(ruleId)).toEqual({
      ok: false,
      error: "notFound",
    });
  });
});

describe("when the summary is ready", () => {
  let meetingId: string;
  const external: ExternalShare[][] = [];
  const warned: string[][] = [];
  const deps = {
    db: testDb,
    claude: new SimulatedSummaryClient(),
    now: () => NOW,
    warn: (ids: string[]) => warned.push(ids),
    emailExternals: async (_: string, shares: ExternalShare[]) => {
      external.push(shares);
    },
  };

  beforeAll(async () => {
    as("ADMIN");
    const create = async (over: Record<string, unknown>) => {
      const result = await actions.createSharingRuleAction(rule(over));
      if (!result.ok) throw new Error(result.error);
      return result.id;
    };
    // Aurora: the team (Rui, Joana, Tiago) and Sofia, with tasks.
    await create({ memberIds: [id("sofia.rocha")] });
    // External: by email, and Tiago, with the transcript.
    await create({
      kind: "EXTERNAL",
      externals: true,
      memberIds: [id("tiago.moreira")],
      includeTasks: false,
      includeTranscript: true,
    });
    // Turned off: does not count.
    const off = await create({ kind: "ALL", team: false, memberIds: [id("ines.carvalho")] });
    await actions.setSharingRuleEnabledAction(off, false);
    // Another project: does not count.
    await create({ projectId: project.get("2026-021"), memberIds: [id("tiago.moreira")] });

    meetingId = (
      await testDb.meeting.create({
        data: {
          id: randomUUID(),
          companyId,
          title: "Revisão de proposta — cliente Norte",
          titleIsDefault: false,
          platform: "TEAMS",
          meetingUrl: `https://teams.microsoft.com/l/meetup-join/${randomUUID()}`,
          sentById: id("joana.faria"),
          projectId: project.get("2026-014"),
          status: "PROCESSING",
          startAt: NOW,
          language: "pt",
          summaryState: "PENDING",
          summaryStateAt: NOW,
        },
      })
    ).id;
    await testDb.transcriptSegment.create({
      data: {
        companyId,
        meetingId,
        position: 0,
        speaker: "Carla Nunes",
        startMs: 2000,
        endMs: 8000,
        text: "A formação pode ficar num orçamento separado?",
      },
    });
    await testDb.meetingParticipant.createMany({
      data: [
        {
          companyId,
          meetingId,
          name: "Marta Silva",
          email: `marta.silva@${EMAIL_DOMAIN}`,
          memberId: id("marta.silva"),
        },
        { companyId, meetingId, name: "Carla Nunes", email: CARLA },
        // Without an email they do not count as external (never by name).
        { companyId, meetingId, name: "Convidado", email: null },
      ],
    });
  });

  it("shares with those who could not see it yet, merges the rules' parts and emails the external people", async () => {
    expect(await generateSummary(deps, meetingId)).toBe("done");
    const shares = await testDb.meetingShare.findMany({ where: { meetingId } });
    // Rui is admin and Joana sent the assistant: they already saw it. Marta is PM and was there.
    expect(
      shares
        .map((s) => ({
          memberId: s.memberId,
          by: s.sharedById,
          tasks: s.includeTasks,
          transcript: s.includeTranscript,
          automatic: s.automatic,
        }))
        .sort((a, b) => a.memberId.localeCompare(b.memberId)),
    ).toEqual(
      [
        {
          memberId: id("sofia.rocha"),
          by: id("joana.faria"),
          tasks: true,
          transcript: false,
          automatic: true,
        },
        {
          memberId: id("tiago.moreira"),
          by: id("joana.faria"),
          tasks: true,
          transcript: true,
          automatic: true,
        },
      ].sort((a, b) => a.memberId.localeCompare(b.memberId)),
    );
    const notices = await testDb.notification.findMany({
      where: { entityId: meetingId, type: "MEETING_SHARED" },
    });
    expect(notices.map((n) => n.recipientId).sort()).toEqual(
      [id("sofia.rocha"), id("tiago.moreira")].sort(),
    );
    expect(notices[0]!.data).toMatchObject({ by: id("joana.faria") });
    expect(warned.at(-1)).toEqual(expect.arrayContaining([id("sofia.rocha"), id("tiago.moreira")]));
    expect(external).toEqual([
      [{ emails: [CARLA], include: { summary: true, tasks: false, transcript: true } }],
    ]);
  });

  it("generating again does not share or send again", async () => {
    await requestSummary(testDb, meetingId, NOW);
    expect(await generateSummary(deps, meetingId)).toBe("done");
    expect(await testDb.meetingShare.count({ where: { meetingId } })).toBe(2);
    expect(external).toHaveLength(1);
  });

  it("the email goes out on behalf of whoever sent the assistant, is recorded and is not repeated", async () => {
    await emailAutoShares(meetingId, external[0]!);
    expect(mocks.emails.map((e) => e.to)).toEqual([CARLA]);
    expect(mocks.emails[0]!.replyTo).toBe(`joana.faria@${EMAIL_DOMAIN}`);
    expect(
      await testDb.emailShare.findFirstOrThrow({ where: { meetingId, email: CARLA } }),
    ).toMatchObject({
      sharedById: id("joana.faria"),
      automatic: true,
      includeTranscript: true,
      includeTasks: false,
    });
    // In an identical meeting, those who already received it by email do not receive it again.
    const { applySharingRules } = await import("./auto-share");
    const again = await testDb.$transaction((tx) => applySharingRules(tx, meetingId));
    expect(again.external).toEqual([]);
  });
});
