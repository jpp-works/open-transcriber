import "server-only";
import { RecallError } from "@/server/integrations/recall/types";
import { handleRecallEvent, lifecycleDeps, type LifecycleDeps } from "./lifecycle";

/** Removes an assistant from Recall.ai, already in the meeting or still to start. */
export async function withdrawBot(recallBotId: string, deps: LifecycleDeps = lifecycleDeps()) {
  try {
    await deps.recall.leaveCall(recallBotId);
  } catch (error) {
    // It has not started yet: Recall.ai wants it cancelled instead of taken out of the meeting. No
    // webhook comes, so the meeting becomes "removed" now.
    if (!(error instanceof RecallError && error.code === "cannot_command_unstarted_bot")) {
      throw error;
    }
    await deps.recall.deleteBot(recallBotId);
    await handleRecallEvent(
      {
        event: "bot.call_ended",
        data: {
          data: { code: "call_ended", sub_code: "bot_received_leave_call" },
          bot: { id: recallBotId },
        },
      },
      deps,
    );
  }
}
