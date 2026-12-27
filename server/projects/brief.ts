import type { PrismaClient } from "@/generated/prisma/client";
import { BRIEF_MAX_CHARS } from "@/server/integrations/anthropic/prompt";
import type { BriefClient } from "@/server/integrations/anthropic/types";

// Project brief. The AI writes it again whenever a document comes in, goes out or returns, from
// every active document. It works like the summary: statuses, up to 3 attempts, resuming those that
// got stuck. The brief kept is always the one made with the current set of documents: a generation
// started before another change is discarded. Each generation and each manual edit is a new version
// (nothing is deleted).

export type BriefDeps = {
  db: PrismaClient;
  claude: BriefClient;
  /** Claude for the demo copies (simulated). */
  demoClaude?: BriefClient;
  now: () => Date;
};

export const BRIEF_MAX_ATTEMPTS = 3;
export const BRIEF_RETRY_AFTER_MS = 60_000;
export const BRIEF_STUCK_AFTER_MS = 5 * 60_000;
/**
 * Wait after the last change to the documents before calling the AI (merges consecutive changes).
 */
export const BRIEF_DEBOUNCE_MS = 10_000;
/** AI briefs per project and per hour, at most (the rest wait; each one costs money). */
export const BRIEF_MAX_PER_HOUR = 20;
/** The most that goes from the documents to the AI (in total). */
export const BRIEF_INPUT_MAX_CHARS = 150_000;

type Tx = Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];

/** A document came in, went out or returned: the brief must be made again. */
export async function requestBrief(db: PrismaClient | Tx, projectId: string, now: Date) {
  await db.project.update({
    where: { id: projectId },
    data: {
      briefState: "PENDING",
      briefStateAt: now,
      briefAttempts: 0,
      briefRevision: { increment: 1 },
    },
  });
}

/** Which documents fit within the limit: the most recent first; the others stay out. */
export function pickDocuments<T extends { text: string }>(
  documents: T[],
  limit = BRIEF_INPUT_MAX_CHARS,
) {
  const used: T[] = [];
  const leftOut: T[] = [];
  let total = 0;
  for (const doc of documents) {
    if (total + doc.text.length <= limit) {
      used.push(doc);
      total += doc.text.length;
    } else {
      leftOut.push(doc);
    }
  }
  return { used, leftOut };
}

async function claim(deps: BriefDeps, projectId: string, minAgeMs: number) {
  const now = deps.now();
  const claimed = await deps.db.project.updateMany({
    where: {
      id: projectId,
      OR: [
        {
          briefState: "PENDING",
          ...(minAgeMs > 0 && { briefStateAt: { lt: new Date(now.getTime() - minAgeMs) } }),
        },
        {
          briefState: "GENERATING",
          briefStateAt: { lt: new Date(now.getTime() - BRIEF_STUCK_AFTER_MS) },
          // Stuck after the last attempt already: gives up (see resumeBriefs).
          briefAttempts: { lt: BRIEF_MAX_ATTEMPTS },
        },
      ],
    },
    data: { briefState: "GENERATING", briefStateAt: now, briefAttempts: { increment: 1 } },
  });
  return claimed.count === 1;
}

/** Writes the brief now (minAgeMs = 0) or only if it has been pending long enough. */
export async function generateBrief(deps: BriefDeps, projectId: string, minAgeMs = 0) {
  if (!(await claim(deps, projectId, minAgeMs))) return "skipped" as const;

  const recent = await deps.db.projectBrief.count({
    where: {
      projectId,
      authorId: null,
      createdAt: { gt: new Date(deps.now().getTime() - 60 * 60_000) },
    },
  });
  if (recent >= BRIEF_MAX_PER_HOUR) {
    // Stays pending, without counting as an attempt: the safety net tries later.
    await deps.db.project.update({
      where: { id: projectId },
      data: { briefState: "PENDING", briefStateAt: deps.now(), briefAttempts: { decrement: 1 } },
    });
    return "throttled" as const;
  }

  const project = await deps.db.project.findUniqueOrThrow({
    where: { id: projectId },
    include: {
      company: { select: { defaultLocale: true, isDemo: true } },
      documents: {
        where: { archivedAt: null },
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        select: { id: true, name: true, text: true },
      },
    },
  });
  const revision = project.briefRevision;
  const { used, leftOut } = pickDocuments(project.documents);

  let text = "";
  if (used.length) {
    try {
      const claude = project.company.isDemo ? (deps.demoClaude ?? deps.claude) : deps.claude;
      ({ text } = await claude.brief({
        language: project.company.defaultLocale,
        project: { code: project.code, name: project.name, client: project.client },
        documents: used.map((d) => ({ name: d.name, text: d.text })),
      }));
    } catch (error) {
      // Only the reason: never the documents' text.
      console.error(
        `Claude: could not write the brief of project ${projectId}.`,
        (error as Error).name,
        (error as Error).message,
      );
      const giveUp = project.briefAttempts >= BRIEF_MAX_ATTEMPTS;
      await deps.db.project.updateMany({
        where: { id: projectId, briefRevision: revision, briefState: "GENERATING" },
        data: { briefState: giveUp ? "FAILED" : "PENDING", briefStateAt: deps.now() },
      });
      return giveUp ? ("failed" as const) : ("retry" as const);
    }
  }

  return deps.db.$transaction(async (tx) => {
    // Anyone touching the documents now waits; a change made meanwhile beats this generation.
    await tx.$queryRaw`select id from "Project" where id = ${projectId} for update`;
    const current = await tx.project.findUniqueOrThrow({
      where: { id: projectId },
      select: { briefRevision: true },
    });
    if (current.briefRevision !== revision) return "stale" as const;
    const last = await tx.projectBrief.findFirst({
      where: { projectId },
      orderBy: { number: "desc" },
      select: { number: true },
    });
    await tx.projectBrief.create({
      data: {
        companyId: project.companyId,
        projectId,
        number: (last?.number ?? 0) + 1,
        text: text.trim().slice(0, BRIEF_MAX_CHARS),
        sourceIds: used.map((d) => d.id),
        leftOutIds: leftOut.map((d) => d.id),
        authorId: null,
      },
    });
    await tx.project.update({
      where: { id: projectId },
      data: { briefState: "IDLE", briefStateAt: deps.now(), briefAttempts: 0 },
    });
    return "done" as const;
  });
}

/** Safety net: briefs pending for over a minute or stuck halfway. */
export async function resumeBriefs(deps: BriefDeps, companyId?: string, limit = 3) {
  const now = deps.now().getTime();
  // Stuck on the last attempt (the server stopped halfway three times): gives up, as with a
  // failure.
  await deps.db.project.updateMany({
    where: {
      ...(companyId && { companyId }),
      briefState: "GENERATING",
      briefStateAt: { lt: new Date(now - BRIEF_STUCK_AFTER_MS) },
      briefAttempts: { gte: BRIEF_MAX_ATTEMPTS },
    },
    data: { briefState: "FAILED", briefStateAt: deps.now() },
  });
  const due = await deps.db.project.findMany({
    where: {
      ...(companyId && { companyId }),
      OR: [
        { briefState: "PENDING", briefStateAt: { lt: new Date(now - BRIEF_RETRY_AFTER_MS) } },
        { briefState: "GENERATING", briefStateAt: { lt: new Date(now - BRIEF_STUCK_AFTER_MS) } },
      ],
    },
    select: { id: true },
    orderBy: { briefStateAt: "asc" },
    take: limit,
  });
  for (const project of due) await generateBrief(deps, project.id, BRIEF_RETRY_AFTER_MS);
  return due.length;
}
