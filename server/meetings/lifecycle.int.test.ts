import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { EMAIL_DOMAIN } from "@/prisma/seed/example-company";
import { writeSeed } from "@/prisma/seed/write";
import { resetTestDb, testDb } from "@/tests/integration/db";
import {
  SIMULATED_TRANSCRIPT,
  SimulatedRecallClient,
} from "@/server/integrations/recall/simulated";
import type { RecallWebhook } from "@/server/integrations/recall/types";

// The life cycle of a meeting with Recall.ai webhooks (simulated, step by step).

vi.mock("@/server/data/db", async () => {
  const { testDb } = await import("@/tests/integration/db");
  return { prisma: testDb };
});
const { handleRecallEvent } = await import("./lifecycle");
const { generateSummary } = await import("./summary");
const { SimulatedSummaryClient } = await import("@/server/integrations/anthropic/simulated");

const NOW = new Date("2026-11-12T15:00:00Z");
let clock = NOW.getTime();
const deliver = async (webhook: RecallWebhook) => {
  await handleRecallEvent(webhook, deps);
};
const recall = new SimulatedRecallClient({
  deliver,
  autoplay: false,
  now: () => new Date(clock),
});
const deps = {
  db: testDb,
  recall,
  now: () => new Date(clock),
  // The summary runs right away, with the simulated Claude (the details are in
  // summary.int.test.ts).
  onSummaryRequested: async (meetingId: string) => {
    await generateSummary(
      { db: testDb, claude: new SimulatedSummaryClient(), now: () => new Date(clock) },
      meetingId,
    );
  },
};

let companyId: string;
let joana: string;
let marta: string;

async function newMeeting(url = "https://teams.microsoft.com/l/meetup-join/abc") {
  const meeting = await testDb.meeting.create({
    data: {
      id: randomUUID(),
      companyId,
      title: "Reunião Teams",
      platform: "TEAMS",
      meetingUrl: url,
      sentById: joana,
    },
  });
  const { botId } = await recall.createBot({
    meetingUrl: url,
    botName: "Notas · Empresa Exemplo, Lda.",
    joinMessage: "x",
    waitingRoomTimeoutSeconds: 600,
    metadata: { meetingId: meeting.id, companyId },
  });
  await testDb.meetingBot.create({
    data: { companyId, meetingId: meeting.id, recallBotId: botId, sentById: joana },
  });
  return { meetingId: meeting.id, botId };
}

const meetingOf = (id: string) => testDb.meeting.findUniqueOrThrow({ where: { id } });
const event = (botId: string, name: string, subCode: string | null = null): RecallWebhook => ({
  event: name,
  data: { data: { code: name, sub_code: subCode }, bot: { id: botId } },
});
/** Waits for the chained steps (transcript requested → ready) to finish. */
const settle = (meetingId: string, status = "READY") =>
  vi.waitFor(async () => expect((await meetingOf(meetingId)).status).toBe(status), {
    timeout: 3000,
  });

beforeAll(async () => {
  await resetTestDb();
  ({ exampleId: companyId } = await writeSeed(
    testDb,
    { regular: "x", temporary: "y" },
    "dev@x.test",
  ));
  const byEmail = async (name: string) =>
    (
      await testDb.member.findFirstOrThrow({
        where: { user: { email: `${name}@${EMAIL_DOMAIN}` } },
      })
    ).id;
  joana = await byEmail("joana.faria");
  marta = await byEmail("marta.silva");
}, 120_000);

beforeEach(() => {
  clock = NOW.getTime();
});

afterAll(async () => {
  await testDb.$disconnect();
});

describe("assistant in the meeting", () => {
  it("waiting room → recording → processing → transcript stored → Ready", async () => {
    const { meetingId, botId } = await newMeeting();
    await recall.advance(botId);
    expect((await meetingOf(meetingId)).status).toBe("WAITING_ROOM");

    await recall.startRecording(botId);
    expect(await meetingOf(meetingId)).toMatchObject({ status: "RECORDING", startAt: NOW });

    clock += 30 * 60 * 1000; // half an hour recording
    await recall.leaveCall(botId);
    await settle(meetingId);

    const meeting = await meetingOf(meetingId);
    expect(meeting).toMatchObject({
      status: "READY",
      recordedSeconds: 1800,
      failureCode: null,
      language: "pt",
    });
    const segments = await testDb.transcriptSegment.findMany({
      where: { meetingId },
      orderBy: { position: "asc" },
    });
    expect(segments).toHaveLength(SIMULATED_TRANSCRIPT.length);
    expect(segments[0]).toMatchObject({
      speaker: "Marta Silva",
      startMs: 2000,
      text: "Bom dia a todos. Vamos rever a proposta para o cliente Norte.",
    });
    expect(segments[2]!.text).toBe("Combinado. Enviamos a proposta revista até sexta-feira.");

    // Attendees by email only: Marta (company email) is linked; the external person is not.
    const participants = await testDb.meetingParticipant.findMany({
      where: { meetingId },
      orderBy: { name: "asc" },
    });
    expect(participants.map((p) => [p.name, p.memberId, p.isHost])).toEqual([
      ["Carla Nunes", null, false],
      ["Marta Silva", marta, true],
    ]);
    // The recording was deleted in Recall.ai. It is deleted right after becoming Ready, so wait for
    // it (checking right away sometimes failed in CI).
    await vi.waitFor(
      async () =>
        expect(
          (await testDb.meetingBot.findFirstOrThrow({ where: { recallBotId: botId } }))
            .mediaDeletedAt,
        ).not.toBeNull(),
      { timeout: 3000 },
    );
  });

  it("without an email, recognises by the stored link and logs it", async () => {
    const tiago = (
      await testDb.member.findFirstOrThrow({
        where: { user: { email: `tiago.moreira@${EMAIL_DOMAIN}` } },
      })
    ).id;
    const alias = await testDb.participantAlias.create({
      data: { companyId, name: "carla nunes", displayName: "Carla Nunes", memberId: tiago },
    });
    try {
      const { meetingId, botId } = await newMeeting(
        "https://teams.microsoft.com/l/meetup-join/alias",
      );
      await recall.advance(botId);
      await recall.startRecording(botId);
      clock += 10 * 60 * 1000;
      await recall.leaveCall(botId);
      await settle(meetingId);

      const carla = await testDb.meetingParticipant.findFirstOrThrow({
        where: { meetingId, name: "Carla Nunes" },
      });
      expect(carla).toMatchObject({ memberId: tiago, matchedBy: "ALIAS", aliasId: alias.id });
      const marta = await testDb.meetingParticipant.findFirstOrThrow({
        where: { meetingId, name: "Marta Silva" },
      });
      expect(marta.matchedBy).toBe("EMAIL");
      const log = await testDb.auditLog.findMany({
        where: { entityId: meetingId, action: "participant.recognised" },
      });
      expect(log.map((l) => l.after)).toEqual([
        { name: "Carla Nunes", memberId: tiago, matchedBy: "ALIAS", aliasId: alias.id },
      ]);
    } finally {
      await testDb.participantAlias.update({
        where: { id: alias.id },
        data: { removedAt: new Date() },
      });
    }
  });

  it("repeated or out-of-order webhooks do not move the status backwards", async () => {
    const { meetingId, botId } = await newMeeting();
    await recall.startRecording(botId);
    await deliver(event(botId, "bot.in_waiting_room"));
    await deliver(event(botId, "bot.joining_call"));
    expect((await meetingOf(meetingId)).status).toBe("RECORDING");
    await recall.leaveCall(botId);
    await settle(meetingId);
    // A repeated transcript.done does not duplicate the utterances or add the time again.
    const seconds = (await meetingOf(meetingId)).recordedSeconds;
    const bot = await testDb.meetingBot.findFirstOrThrow({ where: { recallBotId: botId } });
    await deliver({
      event: "transcript.done",
      data: { bot: { id: botId }, transcript: { id: bot.recallTranscriptId! } },
    });
    expect(await testDb.transcriptSegment.count({ where: { meetingId } })).toBe(
      SIMULATED_TRANSCRIPT.length,
    );
    expect((await meetingOf(meetingId)).recordedSeconds).toBe(seconds);
  });

  it("nobody let it in from the waiting room: Failed, with the reason, and whoever sent it is notified", async () => {
    const { meetingId, botId } = await newMeeting("https://meet.google.com/abc-defg-hij");
    await recall.advance(botId);
    await deliver(event(botId, "bot.call_ended", "timeout_exceeded_waiting_room"));
    await deliver(event(botId, "bot.done"));
    expect(await meetingOf(meetingId)).toMatchObject({
      status: "FAILED",
      failureCode: "waitingRoom",
    });
    const notification = await testDb.notification.findFirstOrThrow({
      where: { entityId: meetingId, type: "BOT_FAILED" },
    });
    expect(notification).toMatchObject({ recipientId: joana });
    expect(notification.data).toMatchObject({ meeting: "Reunião Teams", reason: "waitingRoom" });
    // Repeated: there is no second notice.
    await deliver(event(botId, "bot.call_ended", "timeout_exceeded_waiting_room"));
    expect(await testDb.notification.count({ where: { entityId: meetingId } })).toBe(1);
  });

  it("invalid link: Failed right away, with the reason", async () => {
    const { meetingId, botId } = await newMeeting("https://zoom.us/j/1?simular=link-invalido");
    await recall.advance(botId);
    expect(await meetingOf(meetingId)).toMatchObject({
      status: "FAILED",
      failureCode: "invalidLink",
    });
  });

  it("only the most recent assistant changes the meeting's status (Try again)", async () => {
    const { meetingId, botId } = await newMeeting();
    await deliver(event(botId, "bot.call_ended", "bot_kicked_from_waiting_room"));
    expect((await meetingOf(meetingId)).status).toBe("FAILED");
    // A second assistant for the same meeting.
    const { botId: second } = await recall.createBot({
      meetingUrl: "https://teams.microsoft.com/l/meetup-join/abc",
      botName: "x",
      joinMessage: "x",
      waitingRoomTimeoutSeconds: 600,
      metadata: { meetingId, companyId },
    });
    await testDb.meetingBot.create({
      data: { companyId, meetingId, recallBotId: second, sentById: joana },
    });
    await testDb.meeting.update({ where: { id: meetingId }, data: { status: "SCHEDULED" } });
    await recall.advance(second);
    // A late webhook from the first one spoils nothing.
    await deliver(event(botId, "bot.fatal", "meeting_ended"));
    expect((await meetingOf(meetingId)).status).toBe("WAITING_ROOM");
  });

  it("unknown assistant: ignored; just created (not stored yet): retry", async () => {
    expect(await handleRecallEvent(event("de-outro-ambiente", "bot.done"), deps)).toBe(
      "unknownBot",
    );
    const meeting = await testDb.meeting.create({
      data: {
        id: randomUUID(),
        companyId,
        title: "Reunião Zoom",
        platform: "ZOOM",
        meetingUrl: "https://zoom.us/j/9",
        sentById: joana,
      },
    });
    const early: RecallWebhook = {
      event: "bot.joining_call",
      data: { bot: { id: "ainda-por-guardar", metadata: { meeting_id: meeting.id } } },
    };
    expect(await handleRecallEvent(early, deps)).toBe("notYetLinked");
  });
});
