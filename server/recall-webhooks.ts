import "server-only";
import { calendarDeps } from "@/server/calendars/runner";
import { handleCalendarWebhook } from "@/server/calendars/sync";
import type { RecallWebhook } from "@/server/integrations/recall/types";
import { handleRecallEvent } from "@/server/meetings/lifecycle";

/**
 * Recall.ai webhooks: those of the calendars and those of the assistants (statuses and
 * transcript).
 */
export async function dispatchRecallWebhook(webhook: RecallWebhook) {
  if (webhook.event.startsWith("calendar.")) {
    return handleCalendarWebhook(webhook, calendarDeps());
  }
  return handleRecallEvent(webhook);
}
