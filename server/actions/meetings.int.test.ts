import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { writeSeed } from "@/prisma/seed/write";
import { SimulatedSummaryClient } from "@/server/integrations/anthropic/simulated";
import { signRecallPayload } from "@/server/integrations/recall/signature";
import { RecallError, type RecallWebhook } from "@/server/integrations/recall/types";
import { resetTestDb, testDb } from "@/tests/integration/db";

// Send, try again and remove the assistant; and the Recall.ai webhook endpoint.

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

const SECRET = `whsec_${Buffer.from("segredo-dos-testes-de-webhooks!!").toString("base64")}`;
vi.stubEnv("RECALL_WEBHOOK_SECRET", SECRET);
vi.stubEnv("RECALL_BUSY_WAIT_MS", "1");

const { SimulatedRecallClient } = await import("@/server/integrations/recall/simulated");
const { setRecallClientForTests } = await import("@/server/integrations/recall");
const { handleRecallEvent } = await import("@/server/meetings/lifecycle");
const { generateSummary } = await import("@/server/meetings/summary");
const actions = await import("./meetings");
const { POST } = await import("@/app/api/webhooks/recall/route");

const recall = new SimulatedRecallClient({
  deliver: async (w) => {
    await handleRecallEvent(w);
  },
  autoplay: false,
});
setRecallClientForTests(recall);

let companyId: string;
let otherId: string;
const member = new Map<string, string>();

function as(key: string, role: "USER" | "PM" | "ADMIN", company = companyId) {
  mocks.ctx = {
    kind: "member",
    role,
    memberId: member.get(key),
    userId: `user-${key}`,
    companyId: company,
    companyName: "Empresa Exemplo, Lda.",
    name: key,
    managedProjectIds: new Set(),
  };
}

const TEAMS = "https://teams.microsoft.com/l/meetup-join/19%3ameeting_x%40thread.v2/0";
const botOf = (meetingId: string) =>
  testDb.meetingBot.findFirstOrThrow({ where: { meetingId }, orderBy: { createdAt: "desc" } });

beforeAll(async () => {
  await resetTestDb();
  ({ exampleId: companyId, otherId } = await writeSeed(
    testDb,
    { regular: "x", temporary: "y" },
    "dev@x.test",
  ));
  for (const m of await testDb.member.findMany({ include: { user: true } })) {
    member.set(m.user.email.split("@")[0]!, m.id);
  }
}, 120_000);

beforeEach(() => as("joana.faria", "USER"));

afterAll(async () => {
  setRecallClientForTests(null);
  await testDb.$disconnect();
});

describe("send the assistant", () => {
  it("missing or invalid link", async () => {
    expect(await actions.sendBotAction({ link: "  " })).toEqual({
      ok: false,
      error: "missingLink",
    });
    expect(await actions.sendBotAction({ link: "https://webex.com/x" })).toEqual({
      ok: false,
      error: "invalidLink",
    });
  });

  it("creates the meeting (Reunião Teams) and the assistant; a second one on the same link is rejected", async () => {
    const result = await actions.sendBotAction({ link: ` ${TEAMS} ` });
    expect(result).toMatchObject({ ok: true, platform: "Teams" });
    const id = (result as { id: string }).id;
    expect(await testDb.meeting.findUniqueOrThrow({ where: { id } })).toMatchObject({
      companyId,
      title: "Reunião Teams",
      platform: "TEAMS",
      meetingUrl: TEAMS,
      source: "LINK",
      status: "SCHEDULED",
      sentById: member.get("joana.faria"),
    });
    expect(await testDb.meetingBot.count({ where: { meetingId: id } })).toBe(1);
    expect(await actions.sendBotAction({ link: TEAMS })).toEqual({
      ok: false,
      error: "alreadyActive",
    });
    // Joana sees it in the panel; Sofia (a user who did not send it) does not; the admin sees
    // everything.
    expect((await actions.activeMeetingsAction())!.map((m) => m.id)).toContain(id);
    as("sofia.rocha", "USER");
    expect((await actions.activeMeetingsAction())!.map((m) => m.id)).not.toContain(id);
    as("rui.almeida", "ADMIN");
    expect((await actions.activeMeetingsAction())!.find((m) => m.id === id)).toMatchObject({
      canManage: true,
    });
  });

  it("with a project: the meeting is created with it; without one, stays without; Try again keeps it", async () => {
    const aurora = await testDb.project.findFirstOrThrow({ where: { code: "2026-014" } });
    const url = (n: number) => `https://zoom.us/j/90${n}`;
    const sent = await actions.sendBotAction({ link: url(1), projectId: aurora.id });
    const id = (sent as { id: string }).id;
    const projectOf = async (meetingId: string) =>
      (await testDb.meeting.findUniqueOrThrow({ where: { id: meetingId } })).projectId;
    expect(await projectOf(id)).toBe(aurora.id);
    const none = await actions.sendBotAction({ link: url(2), projectId: "" });
    expect(await projectOf((none as { id: string }).id)).toBeNull();

    await testDb.meeting.update({ where: { id }, data: { status: "FAILED" } });
    expect(await actions.retryBotAction({ meetingId: id })).toMatchObject({ ok: true, id });
    expect(await projectOf(id)).toBe(aurora.id);
  });

  it("with the project chosen when sending, that project's auto-sharing runs with the summary", async () => {
    const aurora = await testDb.project.findFirstOrThrow({ where: { code: "2026-014" } });
    await testDb.sharingRule.create({
      data: { companyId, kind: "PROJECT", projectId: aurora.id, team: true },
    });
    const sharedWith = async (link: string, projectId: string) => {
      const sent = await actions.sendBotAction({ link, projectId });
      const meetingId = (sent as { id: string }).id;
      await testDb.transcriptSegment.create({
        data: {
          companyId,
          meetingId,
          position: 0,
          speaker: "Joana Faria",
          startMs: 0,
          endMs: 4000,
          text: "Enviamos a proposta revista até sexta-feira.",
        },
      });
      await testDb.meeting.update({
        where: { id: meetingId },
        data: { status: "PROCESSING", summaryState: "PENDING" },
      });
      const deps = { db: testDb, claude: new SimulatedSummaryClient(), now: () => new Date() };
      expect(await generateSummary(deps, meetingId)).toBe("done");
      const shares = await testDb.meetingShare.findMany({ where: { meetingId } });
      return shares.map((s) => s.memberId);
    };
    // From the team, only Tiago could not see it yet (Rui is admin; Joana sent the assistant).
    expect(await sharedWith("https://zoom.us/j/921", aurora.id)).toEqual([
      member.get("tiago.moreira"),
    ]);
    expect(await sharedWith("https://zoom.us/j/922", "")).toEqual([]);
    await testDb.sharingRule.deleteMany();
  });

  it("project outside the team, from another company or non-existent: rejected, with no meeting or assistant", async () => {
    const erp = await testDb.project.findFirstOrThrow({ where: { code: "2026-009" } });
    const foreign = await testDb.project.create({
      data: { companyId: otherId, code: "X-2", name: "De outra empresa" },
    });
    const before = [await testDb.meeting.count(), await testDb.meetingBot.count()];
    for (const projectId of [erp.id, foreign.id, "nao-existe", 5]) {
      expect(await actions.sendBotAction({ link: "https://zoom.us/j/910", projectId })).toEqual({
        ok: false,
        error: "invalidProject",
      });
    }
    // Not even the admin can choose another company's projects.
    as("rui.almeida", "ADMIN");
    expect(
      await actions.sendBotAction({ link: "https://zoom.us/j/910", projectId: foreign.id }),
    ).toEqual({ ok: false, error: "invalidProject" });
    expect([await testDb.meeting.count(), await testDb.meetingBot.count()]).toEqual(before);
  });

  it("Recall.ai with no free assistants (507): tries again and, if it persists, warns", async () => {
    const spy = vi
      .spyOn(recall, "createBot")
      .mockRejectedValueOnce(new RecallError(507, "sem bots"))
      .mockRejectedValueOnce(new RecallError(507, "sem bots"));
    expect(
      await actions.sendBotAction({ link: "https://meet.google.com/abc-defg-hij" }),
    ).toMatchObject({ ok: true, platform: "Google Meet" });
    expect(spy).toHaveBeenCalledTimes(3);
    spy.mockReset();
    spy.mockRejectedValue(new RecallError(507, "sem bots"));
    expect(await actions.sendBotAction({ link: "https://zoom.us/j/555" })).toEqual({
      ok: false,
      error: "busy",
    });
    // Without an assistant the meeting does not stay.
    expect(await testDb.meeting.count({ where: { meetingUrl: "https://zoom.us/j/555" } })).toBe(0);
    spy.mockRestore();
  });
});

describe("remove and try again", () => {
  it("only whoever sent it, the project's PM or the admin can remove it", async () => {
    const meeting = await testDb.meeting.findFirstOrThrow({ where: { meetingUrl: TEAMS } });
    as("tiago.moreira", "USER");
    expect(await actions.removeBotAction({ meetingId: meeting.id })).toEqual({
      ok: false,
      error: "forbidden",
    });
    as("joana.faria", "USER");
    await recall.advance((await botOf(meeting.id)).recallBotId);
    expect(await actions.removeBotAction({ meetingId: meeting.id })).toMatchObject({ ok: true });
    // In the waiting room: it recorded nothing; it ends up "removed", without a notice and out of
    // the panel.
    expect(await testDb.meeting.findUniqueOrThrow({ where: { id: meeting.id } })).toMatchObject({
      status: "FAILED",
      failureCode: "removed",
    });
    expect(await testDb.notification.count({ where: { entityId: meeting.id } })).toBe(0);
    expect((await actions.activeMeetingsAction())!.map((m) => m.id)).not.toContain(meeting.id);
  });

  it("removing an assistant that has not started yet: cancels it (no error)", async () => {
    const result = await actions.sendBotAction({ link: "https://zoom.us/j/777000" });
    const meetingId = (result as { id: string }).id;
    // The simulated Recall.ai rejects leave_call before the bot starts, like the real one.
    const spy = vi.spyOn(recall, "deleteBot");
    expect(await actions.removeBotAction({ meetingId })).toMatchObject({ ok: true });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(await testDb.meeting.findUniqueOrThrow({ where: { id: meetingId } })).toMatchObject({
      status: "FAILED",
      failureCode: "removed",
    });
    spy.mockRestore();
  });

  it("Try again: a new assistant for the same meeting", async () => {
    const meeting = await testDb.meeting.findFirstOrThrow({ where: { meetingUrl: TEAMS } });
    expect(await actions.retryBotAction({ meetingId: meeting.id })).toMatchObject({ ok: true });
    expect(await testDb.meetingBot.count({ where: { meetingId: meeting.id } })).toBe(2);
    expect(await testDb.meeting.findUniqueOrThrow({ where: { id: meeting.id } })).toMatchObject({
      status: "SCHEDULED",
      failureCode: null,
    });
    // There is already an active one: no new attempt.
    expect(await actions.retryBotAction({ meetingId: meeting.id })).toEqual({
      ok: false,
      error: "invalidState",
    });
  });

  it("from another company: does not exist", async () => {
    const meeting = await testDb.meeting.findFirstOrThrow({ where: { meetingUrl: TEAMS } });
    const paulo = await testDb.member.findFirstOrThrow({ where: { companyId: otherId } });
    member.set("paulo", paulo.id);
    as("paulo", "ADMIN", otherId);
    expect(await actions.removeBotAction({ meetingId: meeting.id })).toEqual({
      ok: false,
      error: "notFound",
    });
    expect(await actions.activeMeetingsAction()).toEqual([]);
  });
});

describe("webhook endpoint", () => {
  const post = (
    webhook: RecallWebhook,
    { id = `msg_${Math.random()}`, secret = SECRET, ts = Math.floor(Date.now() / 1000) } = {},
  ) => {
    const body = JSON.stringify(webhook);
    return POST(
      new Request("http://localhost/api/webhooks/recall", {
        method: "POST",
        body,
        headers: {
          "webhook-id": id,
          "webhook-timestamp": String(ts),
          "webhook-signature": signRecallPayload(secret, id, ts, body),
        },
      }),
    );
  };

  it("signed: handled; repeated (same webhook-id): answers without handling it again", async () => {
    const meeting = await testDb.meeting.findFirstOrThrow({ where: { meetingUrl: TEAMS } });
    const bot = await botOf(meeting.id);
    const webhook = {
      event: "bot.in_waiting_room",
      data: { data: { code: "in_waiting_room" }, bot: { id: bot.recallBotId } },
    };
    const first = await post(webhook, { id: "msg_unico" });
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ ok: true, result: "handled" });
    expect((await testDb.meeting.findUniqueOrThrow({ where: { id: meeting.id } })).status).toBe(
      "WAITING_ROOM",
    );
    const again = await post(webhook, { id: "msg_unico" });
    expect(await again.json()).toMatchObject({ duplicate: true });
  });

  it("wrong or old signature: 401, and nothing changes", async () => {
    const other = `whsec_${Buffer.from("um-segredo-que-nao-e-o-nosso!!!!").toString("base64")}`;
    const webhook = { event: "bot.done", data: { bot: { id: "qualquer" } } };
    expect((await post(webhook, { secret: other })).status).toBe(401);
    expect((await post(webhook, { ts: Math.floor(Date.now() / 1000) - 3600 })).status).toBe(401);
  });

  it("assistant just created and not stored yet: 503 so Recall.ai retries", async () => {
    const meeting = await testDb.meeting.findFirstOrThrow({ where: { meetingUrl: TEAMS } });
    const response = await post({
      event: "bot.joining_call",
      data: { bot: { id: "por-guardar", metadata: { meeting_id: meeting.id } } },
    });
    expect(response.status).toBe(503);
  });
});
