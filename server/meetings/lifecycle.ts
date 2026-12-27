import "server-only";
import type { MeetingStatus, Prisma, PrismaClient } from "@/generated/prisma/client";
import { lockMeeting } from "@/server/calendars/locks";
import { prisma } from "@/server/data/db";
import { recallClient } from "@/server/integrations/recall";
import type { RecallClient, RecallWebhook } from "@/server/integrations/recall/types";
import { BOT_DEFAULTS } from "./defaults";
import { failureReason, type FailureReason } from "./failure";
import { recogniseParticipants } from "./recognise";
import { warnByEmail } from "@/server/notifications/email-warning";
import { scheduleSummary } from "./summary-runner";

// What happens to a meeting with each Recall.ai webhook (docs.recall.ai, "Bot status change events"
// and "Recording webhooks"). joining_call / in_waiting_room / in_call_not_recording → In the
// waiting room. in_call_recording → Recording. call_ended / fatal → Processing, if it got to
// record; otherwise Failed (with the reason). done → requests the transcript (at the end of the
// meeting, automatic language). transcript.done → stores the utterances and participants; deletes
// the recording; requests the summary (the meeting stays Processing until it is done: summary.ts).
// transcript.failed → Failed. Recall.ai guarantees neither the order nor a single delivery of each
// webhook: statuses only move forward and each step can be repeated without doing harm. Only a
// meeting's most recent assistant changes its status ("Try again" creates another).

export type LifecycleDeps = {
  db: PrismaClient;
  recall: RecallClient;
  now: () => Date;
  /** Transcript stored: starts the summary (by default right after, without blocking). */
  onSummaryRequested?: (meetingId: string) => void | Promise<void>;
  /** Email notice to those who got notifications (by default, warnByEmail). */
  warn?: (memberIds: string[]) => void;
};

export const lifecycleDeps = (): LifecycleDeps => ({
  db: prisma,
  recall: recallClient(),
  now: () => new Date(),
  onSummaryRequested: scheduleSummary,
  warn: warnByEmail,
});

/** Status order: only forward. Failed can only come before Processing. */
const RANK: Record<MeetingStatus, number> = {
  SCHEDULED: 0,
  WAITING_ROOM: 1,
  RECORDING: 2,
  PROCESSING: 3,
  FAILED: 3,
  READY: 4,
};

export type HandleResult = "handled" | "ignored" | "unknownBot" | "notYetLinked";

export async function handleRecallEvent(
  webhook: RecallWebhook,
  deps: LifecycleDeps = lifecycleDeps(),
): Promise<HandleResult> {
  const recallBotId = webhook.data.bot?.id;
  if (!recallBotId) return "ignored";
  const bot = await deps.db.meetingBot.findUnique({ where: { recallBotId } });
  if (!bot) {
    // An assistant just created whose webhook arrived before it was stored: it is ours (the meeting
    // exists), so Recall.ai is asked to retry. Unknown: from another environment with the same
    // Recall.ai account; ignored.
    const meetingId = webhook.data.bot?.metadata?.meeting_id;
    const ours = meetingId && (await deps.db.meeting.findUnique({ where: { id: meetingId } }));
    return ours ? "notYetLinked" : "unknownBot";
  }

  const subCode = webhook.data.data?.sub_code ?? null;
  // The event's own time, when it comes (also right when the status arrives late, by asking
  // Recall.ai); otherwise, now.
  const at = Date.parse(webhook.data.data?.updated_at ?? "");
  const now = Number.isFinite(at) ? new Date(at) : deps.now();
  switch (webhook.event) {
    case "bot.joining_call":
    case "bot.in_waiting_room":
    case "bot.in_call_not_recording":
      await moveBot(deps, bot.id, "WAITING_ROOM", { lastCode: webhook.event });
      break;
    case "bot.in_call_recording":
      await moveBot(deps, bot.id, "RECORDING", {
        lastCode: webhook.event,
        recordingStartedAt: bot.recordingStartedAt ?? now,
      });
      break;
    case "bot.call_ended":
    case "bot.fatal": {
      const recorded = bot.recordingStartedAt !== null;
      await moveBot(deps, bot.id, recorded ? "PROCESSING" : "FAILED", {
        lastCode: webhook.event,
        lastSubCode: subCode,
        endedAt: bot.endedAt ?? now,
      });
      break;
    }
    case "bot.done":
      await requestTranscript(deps, bot.id);
      break;
    case "transcript.done":
      await importTranscript(deps, bot.id, webhook.data.transcript?.id ?? bot.recallTranscriptId);
      break;
    case "transcript.failed":
      await moveBot(deps, bot.id, "FAILED", {
        lastCode: webhook.event,
        lastSubCode: "transcriptFailed",
      });
      break;
    default:
      return "ignored";
  }
  return "handled";
}

type BotChanges = {
  lastCode?: string;
  lastSubCode?: string | null;
  recordingStartedAt?: Date;
  endedAt?: Date;
  recallRecordingId?: string;
  recallTranscriptId?: string;
};

/**
 * Changes the assistant's status (forward only) and, if it is the meeting's most recent, the
 * meeting's. On failure, notifies whoever sent it ("The assistant did not join…"). Removed after
 * another one already failed ("Try again"): the meeting goes back to Failed with that failure's
 * reason, so it does not disappear from the Calendar and History.
 */
async function moveBot(
  deps: LifecycleDeps,
  botId: string,
  status: MeetingStatus,
  changes: BotChanges,
) {
  const { meetingId } = await deps.db.meetingBot.findUniqueOrThrow({
    where: { id: botId },
    select: { meetingId: true },
  });
  const notified = await deps.db.$transaction(async (tx) => {
    // A failure arriving while the calendar decides whether the meeting goes waits for its turn.
    await lockMeeting(tx, meetingId);
    const bot = await tx.meetingBot.findUniqueOrThrow({
      where: { id: botId },
      include: { meeting: true },
    });
    const forward =
      RANK[status] > RANK[bot.status] &&
      !(status === "FAILED" && RANK[bot.status] >= RANK.PROCESSING);
    // transcript.failed: Processing → Failed is the only step back allowed.
    const transcriptFailed = status === "FAILED" && bot.status === "PROCESSING";
    await tx.meetingBot.update({
      where: { id: botId },
      data: { ...changes, ...((forward || transcriptFailed) && { status }) },
    });
    if (!forward && !transcriptFailed) return null;

    const latest = await tx.meetingBot.findFirstOrThrow({
      where: { meetingId: bot.meetingId },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });
    if (latest.id !== botId) return null;
    const reason =
      status === "FAILED" ? failureReason(changes.lastSubCode ?? bot.lastSubCode) : null;
    const before = reason === "removed" ? await lastFailure(tx, bot.meetingId) : null;
    await tx.meeting.update({
      where: { id: bot.meetingId },
      data: {
        // Transcript stored: the meeting only becomes Ready with the summary (summary.ts).
        ...(status === "READY"
          ? { summaryState: "PENDING", summaryStateAt: deps.now(), summaryAttempts: 0 }
          : { status }),
        failureCode: before ?? reason,
        ...(status === "RECORDING" &&
          !bot.meeting.startAt && { startAt: changes.recordingStartedAt }),
        ...(changes.endedAt && !before && { endAt: changes.endedAt }),
      },
    });
    // Whoever removed the assistant from the waiting room knows what they did: no notice.
    if (status === "FAILED" && reason !== "removed") {
      await tx.notification.create({
        data: {
          companyId: bot.companyId,
          recipientId: bot.sentById,
          type: "BOT_FAILED",
          entityType: "Meeting",
          entityId: bot.meetingId,
          data: {
            meeting: bot.meeting.title,
            reason: reason!,
            minutes:
              (await tx.companySettings.findUnique({ where: { companyId: bot.companyId } }))
                ?.waitingRoomMinutes ?? BOT_DEFAULTS.waitingRoomMinutes,
          },
        },
      });
      return bot.sentById;
    }
    return null;
  });
  if (notified) deps.warn?.([notified]);
}

/** The reason of the meeting's last failure, not counting assistants removed by someone. */
async function lastFailure(
  tx: Prisma.TransactionClient,
  meetingId: string,
): Promise<FailureReason | null> {
  const failed = await tx.meetingBot.findMany({
    where: { meetingId, status: "FAILED" },
    orderBy: { createdAt: "desc" },
    select: { lastSubCode: true },
  });
  return failed.map((b) => failureReason(b.lastSubCode)).find((r) => r !== "removed") ?? null;
}

/**
 * bot.done: requests the transcript of the recording (once). Without a recording there is nothing
 * to request.
 */
async function requestTranscript(deps: LifecycleDeps, botId: string) {
  const bot = await deps.db.meetingBot.findUniqueOrThrow({ where: { id: botId } });
  if (bot.status !== "PROCESSING" || bot.recallTranscriptId) return;
  const { recordingId } = await deps.recall.getRecording(bot.recallBotId);
  if (!recordingId) {
    await moveBot(deps, botId, "FAILED", { lastCode: "bot.done", lastSubCode: "noRecording" });
    return;
  }
  const { transcriptId } = await deps.recall.createTranscript(recordingId);
  await deps.db.meetingBot.update({
    where: { id: botId },
    data: { recallRecordingId: recordingId, recallTranscriptId: transcriptId },
  });
}

/**
 * transcript.done: stores the utterances (speaker, start and end, text) and the participants, adds
 * up the recorded time, makes the meeting Ready and deletes the recording in Recall.ai. Repeating
 * duplicates nothing: this meeting's utterances and participants are replaced.
 */
export async function importTranscript(
  deps: LifecycleDeps,
  botId: string,
  transcriptId: string | null,
) {
  const bot = await deps.db.meetingBot.findUniqueOrThrow({ where: { id: botId } });
  if (!transcriptId || bot.status === "READY") return;
  const [transcript, participants] = await Promise.all([
    deps.recall.downloadTranscript(transcriptId),
    deps.recall.downloadParticipants(bot.recallBotId),
  ]);

  const segments = transcript
    .filter((part) => part.words.length > 0)
    .map((part, position) => {
      const first = part.words[0]!;
      const last = part.words.at(-1)!;
      return {
        companyId: bot.companyId,
        meetingId: bot.meetingId,
        position,
        speaker: part.participant.name?.trim() || `#${part.participant.id}`,
        startMs: Math.round(first.start_timestamp.relative * 1000),
        endMs: Math.round((last.end_timestamp ?? last.start_timestamp).relative * 1000),
        text: part.words
          .map((w) => w.text)
          .join(" ")
          .replace(/\s+([,.;:!?])/g, "$1"),
      };
    });

  // Attendees: by email, by the stored link or by name (recognise.ts). A link made by hand in this
  // meeting stays if the transcript is imported again.
  const incoming = participants.map((p) => ({
    name: p.name?.trim() || `#${p.id}`,
    email: p.email?.trim().toLowerCase() || null,
  }));
  const manual = new Map(
    (
      await deps.db.meetingParticipant.findMany({
        where: { meetingId: bot.meetingId, matchedBy: "MANUAL", memberId: { not: null } },
        select: { name: true, memberId: true },
      })
    ).map((p) => [p.name, p.memberId!]),
  );
  const recognised = await recogniseParticipants(deps.db, bot.companyId, incoming, manual);
  // Anyone already recognised this way in this meeting (repeated import) is not logged again.
  const before = new Set(
    (
      await deps.db.meetingParticipant.findMany({
        where: { meetingId: bot.meetingId, memberId: { not: null } },
        select: { name: true, memberId: true },
      })
    ).map((p) => `${p.name}|${p.memberId}`),
  );

  // The most frequent language of the utterances ("pt-PT" and "pt" count as "pt").
  const languages = new Map<string, number>();
  for (const part of transcript) {
    const language = part.language_code?.split("-")[0]?.toLowerCase();
    if (language) languages.set(language, (languages.get(language) ?? 0) + part.words.length);
  }
  const language = [...languages].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

  const seconds =
    bot.recordingStartedAt && bot.endedAt
      ? Math.max(0, Math.round((bot.endedAt.getTime() - bot.recordingStartedAt.getTime()) / 1000))
      : Math.round((segments.at(-1)?.endMs ?? 0) / 1000);

  await deps.db.$transaction(async (tx) => {
    await tx.transcriptSegment.deleteMany({ where: { meetingId: bot.meetingId } });
    await tx.transcriptSegment.createMany({ data: segments });
    await tx.meetingParticipant.deleteMany({ where: { meetingId: bot.meetingId } });
    await tx.meetingParticipant.createMany({
      data: participants.map((p, i) => ({
        companyId: bot.companyId,
        meetingId: bot.meetingId,
        name: incoming[i]!.name,
        email: incoming[i]!.email,
        isHost: Boolean(p.is_host),
        ...recognised[i]!,
      })),
    });
    // Recognising by name or by a stored link gives access to the meeting: it is logged (the app
    // does it, without a person). Email and by-hand links are already recorded.
    const automatic = recognised
      .map((r, i) => ({ ...r, name: incoming[i]!.name }))
      .filter((r) => r.matchedBy === "NAME" || r.matchedBy === "ALIAS")
      .filter((r) => !before.has(`${r.name}|${r.memberId}`));
    if (automatic.length) {
      await tx.auditLog.createMany({
        data: automatic.map((r) => ({
          companyId: bot.companyId,
          actorUserId: null,
          entityType: "Meeting",
          entityId: bot.meetingId,
          action: "participant.recognised",
          after: { name: r.name, memberId: r.memberId, matchedBy: r.matchedBy, aliasId: r.aliasId },
        })),
      });
    }
    await tx.meeting.update({
      where: { id: bot.meetingId },
      data: { recordedSeconds: { increment: seconds }, ...(language && { language }) },
    });
  });
  await moveBot(deps, botId, "READY", { recallTranscriptId: transcriptId });
  const meeting = await deps.db.meeting.findUniqueOrThrow({
    where: { id: bot.meetingId },
    select: { summaryState: true },
  });
  if (meeting.summaryState === "PENDING") await deps.onSummaryRequested?.(bot.meetingId);

  // Recall.ai keeps the minimum: the recording is deleted right away. If that fails, the 7-day
  // retention takes care of it; the meeting is not affected.
  try {
    await deps.recall.deleteMedia(bot.recallBotId);
    await deps.db.meetingBot.update({ where: { id: botId }, data: { mediaDeletedAt: deps.now() } });
  } catch (error) {
    console.error(`Recall.ai: could not delete the recording of bot ${bot.recallBotId}.`, error);
  }
}
