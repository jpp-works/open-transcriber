import "server-only";
import { after } from "next/server";
import { prisma } from "@/server/data/db";
import { summaryClient } from "@/server/integrations/anthropic";
import { warnByEmail } from "@/server/notifications/email-warning";
import { emailAutoShares } from "./share-email";
import { generateSummary, resumeSummaries, type SummaryDeps } from "./summary";

// Where the summary really runs, with the app's Claude and database.

export const summaryDeps = (): SummaryDeps => ({
  db: prisma,
  claude: summaryClient(),
  demoClaude: summaryClient({ demo: true }),
  now: () => new Date(),
  warn: warnByEmail,
  emailExternals: emailAutoShares,
});

async function run(meetingId: string) {
  try {
    await generateSummary(summaryDeps(), meetingId);
  } catch (error) {
    // Stays pending: the safety net (resumeSummaries) tries again.
    console.error(`Summary of meeting ${meetingId} interrupted.`, error);
  }
}

/**
 * Generates the summary without making the caller wait: after the response, in a request (webhook,
 * action); right after, outside one (simulated Recall.ai, daily job).
 */
export function scheduleSummary(meetingId: string) {
  try {
    after(() => run(meetingId));
  } catch {
    void run(meetingId);
  }
}

/** Safety net: resumes the pending and stuck ones of a company (or of all). */
export async function resumePendingSummaries(companyId?: string) {
  try {
    return await resumeSummaries(summaryDeps(), companyId);
  } catch (error) {
    console.error("Could not resume the pending summaries.", error);
    return 0;
  }
}

/** The same, without making the caller wait (Calendar panel, opening a meeting). */
export function scheduleResume(companyId: string) {
  try {
    after(() => resumePendingSummaries(companyId));
  } catch {
    void resumePendingSummaries(companyId);
  }
}
