import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { EMAIL_DOMAIN } from "@/prisma/seed/example-company";
import { writeSeed } from "@/prisma/seed/write";
import { SimulatedRecallClient } from "@/server/integrations/recall/simulated";
import { resetTestDb, testDb } from "@/tests/integration/db";

// If the endpoint is not registered in Recall.ai, no webhook arrives and the panel would stay "In
// the waiting room". Here every webhook is lost on purpose; asking Recall.ai must still take the
// meeting to Ready.

vi.mock("@/server/data/db", async () => {
  const { testDb } = await import("@/tests/integration/db");
  return { prisma: testDb };
});
const { syncStaleBots, STALE_MS } = await import("./sync");
const { generateSummary } = await import("./summary");
const { SimulatedSummaryClient } = await import("@/server/integrations/anthropic/simulated");

const lost: string[] = [];
const recall = new SimulatedRecallClient({
  deliver: async (webhook) => {
    lost.push(webhook.event);
  },
  autoplay: false,
});
const deps = {
  db: testDb,
  recall,
  now: () => new Date(),
  onSummaryRequested: async (meetingId: string) => {
    await generateSummary(
      { db: testDb, claude: new SimulatedSummaryClient(), now: () => new Date() },
      meetingId,
    );
  },
};

let companyId: string;
let joana: string;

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

/** Time passes: the assistant has had no news (and no query) for over a minute. */
async function age(botId: string) {
  const old = new Date(Date.now() - STALE_MS - 1000);
  await testDb.$executeRaw`update "MeetingBot" set "updatedAt" = ${old}, "lastSyncedAt" = ${old} where "recallBotId" = ${botId}`;
}

describe("when the webhooks do not arrive", () => {
  it("asking Recall.ai takes the meeting from the waiting room to Ready", async () => {
    const meeting = await testDb.meeting.create({
      data: {
        id: randomUUID(),
        companyId,
        title: "Reunião Teams",
        platform: "TEAMS",
        meetingUrl: "https://teams.microsoft.com/l/meetup-join/perdidos",
        sentById: joana,
      },
    });
    const { botId } = await recall.createBot({
      meetingUrl: meeting.meetingUrl,
      botName: "x",
      joinMessage: "x",
      waitingRoomTimeoutSeconds: 600,
      metadata: { meetingId: meeting.id, companyId },
    });
    await testDb.meetingBot.create({
      data: { companyId, meetingId: meeting.id, recallBotId: botId, sentById: joana },
    });

    // It joins and records, but the webhooks are lost.
    await recall.advance(botId);
    await recall.startRecording(botId);
    expect(lost).toContain("bot.in_call_recording");
    const status = async () =>
      (await testDb.meeting.findUniqueOrThrow({ where: { id: meeting.id } })).status;
    expect(await status()).toBe("SCHEDULED");

    // A minute has not passed yet: does not ask.
    expect(await syncStaleBots(companyId, deps)).toBe(0);
    await age(botId);
    expect(await syncStaleBots(companyId, deps)).toBe(1);
    expect(await status()).toBe("RECORDING");
    // Right after, it does not ask again (once a minute at most).
    expect(await syncStaleBots(companyId, deps)).toBe(0);

    // It leaves; the final webhooks are lost too. One query requests the transcript and, if it is
    // already done, stores it right away.
    await recall.leaveCall(botId);
    await age(botId);
    await syncStaleBots(companyId, deps);
    expect(await testDb.meeting.findUniqueOrThrow({ where: { id: meeting.id } })).toMatchObject({
      status: "READY",
      language: "pt",
    });
    expect(await testDb.transcriptSegment.count({ where: { meetingId: meeting.id } })).toBe(5);
  });
});
