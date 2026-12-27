import "server-only";
import { after } from "next/server";
import { prisma } from "@/server/data/db";
import { briefClient } from "@/server/integrations/anthropic";
import { BRIEF_DEBOUNCE_MS, generateBrief, resumeBriefs, type BriefDeps } from "./brief";

// Where the brief really runs, with the app's Claude and database.

export const briefDeps = (): BriefDeps => ({
  db: prisma,
  claude: briefClient(),
  demoClaude: briefClient({ demo: true }),
  now: () => new Date(),
});

async function run(projectId: string) {
  try {
    // Waits for consecutive changes to finish: only the last one gets to call the AI (the others
    // find the brief pending for less time and leave). If a document changed during generation
    // ("stale"), the brief became pending again and nobody else will ask for it: wait and generate
    // again (at most 5 times).
    for (let round = 0; round < 5; round++) {
      await new Promise((resolve) => setTimeout(resolve, BRIEF_DEBOUNCE_MS + 500));
      if ((await generateBrief(briefDeps(), projectId, BRIEF_DEBOUNCE_MS)) !== "stale") return;
    }
  } catch (error) {
    // Stays pending: the safety net (resumeBriefs) tries again.
    console.error(`Brief of project ${projectId} interrupted.`, (error as Error).name);
  }
}

/** Writes the brief shortly after, without making the caller wait. */
export function scheduleBrief(projectId: string) {
  try {
    after(() => run(projectId));
  } catch {
    void run(projectId);
  }
}

/** Safety net on opening the panel: resumes the company's pending and stuck ones. */
export function scheduleBriefResume(companyId: string) {
  const resume = async () => {
    try {
      await resumeBriefs(briefDeps(), companyId);
    } catch (error) {
      console.error("Could not resume the pending briefs.", (error as Error).name);
    }
  };
  try {
    after(resume);
  } catch {
    void resume();
  }
}
