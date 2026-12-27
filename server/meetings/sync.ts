import "server-only";
import { prisma } from "@/server/data/db";
import { recallClient } from "@/server/integrations/recall";
import { handleRecallEvent, type LifecycleDeps } from "./lifecycle";

// Safety net for when the webhooks do not arrive (e.g. the endpoint is not registered). While
// someone has the panel open, active assistants without news for over a minute ask Recall.ai for
// their status directly and apply it as if it were a webhook. Once a minute per assistant at most,
// to stay within Recall.ai's request limit.

export const STALE_MS = 60_000;
const MAX_PER_CALL = 5;

export async function syncStaleBots(
  companyId: string,
  deps: LifecycleDeps = { db: prisma, recall: recallClient(), now: () => new Date() },
) {
  const now = deps.now();
  const before = new Date(now.getTime() - STALE_MS);
  const stale = await deps.db.meetingBot.findMany({
    where: {
      companyId,
      status: { in: ["SCHEDULED", "WAITING_ROOM", "RECORDING", "PROCESSING"] },
      updatedAt: { lt: before },
      OR: [{ lastSyncedAt: null }, { lastSyncedAt: { lt: before } }],
    },
    orderBy: { updatedAt: "asc" },
    take: MAX_PER_CALL,
  });

  for (const bot of stale) {
    await deps.db.meetingBot.update({ where: { id: bot.id }, data: { lastSyncedAt: now } });
    try {
      const changes = await deps.recall.getStatusChanges(bot.recallBotId);
      for (const change of changes) {
        await handleRecallEvent(
          {
            event: `bot.${change.code}`,
            data: {
              data: { code: change.code, sub_code: change.subCode, updated_at: change.createdAt },
              bot: { id: bot.recallBotId },
            },
          },
          deps,
        );
      }
      // The requested transcript may be ready without the webhook having arrived.
      const current = await deps.db.meetingBot.findUniqueOrThrow({ where: { id: bot.id } });
      if (current.status === "PROCESSING" && current.recallTranscriptId) {
        const status = await deps.recall.getTranscriptStatus(current.recallTranscriptId);
        if (status === "done" || status === "failed") {
          await handleRecallEvent(
            {
              event: `transcript.${status}`,
              data: {
                bot: { id: bot.recallBotId },
                transcript: { id: current.recallTranscriptId },
              },
            },
            deps,
          );
        }
      }
    } catch (error) {
      // Left for the next time; the panel keeps working.
      console.error(`Recall.ai: could not check bot ${bot.recallBotId}.`, error);
    }
  }
  return stale.length;
}
