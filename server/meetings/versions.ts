import type { Prisma, PrismaClient } from "@/generated/prisma/client";

// Versions of the general summary: every change creates a new version with the full content and
// what changed; none is ever deleted. The current version's decisions are mirrored in the Decision
// table.

export type VersionDecision = {
  text: string;
  /** Who decided (speaker) and the minute, when they come from the transcript. */
  speaker: string | null;
  startMs: number | null;
  /** AI, edited by someone (EDITED) or added by hand (ADDED). */
  origin: "AI" | "EDITED" | "ADDED";
  /** Who edited or added it. */
  byId: string | null;
};

/** A summary note. editedAt: when its author edited it (shows "edited"). */
export type VersionNote = { text: string; byId: string; at: string; editedAt?: string };

export type VersionContent = {
  paragraphs: string[];
  decisions: VersionDecision[];
  notes: VersionNote[];
};

/** What changed, translated in the interface ("changed 1 decision, added a note"). */
export type VersionChange =
  | { code: "aiGenerated" }
  | { code: "text" }
  | { code: "decisionsChanged"; count: number }
  | { code: "decisionsAdded"; count: number }
  | { code: "decisionsRemoved"; count: number }
  | { code: "note" }
  | { code: "noteEdited" }
  | { code: "noteRemoved" }
  | { code: "restored"; number: number };

/** Paragraphs from the text box: separated by a blank line. */
export function paragraphsFromText(text: string): string[] {
  return text
    .replace(/\r\n/g, "\n")
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s*\n\s*/g, " ").trim())
    .filter(Boolean);
}

/** The text box from the paragraphs. */
export const textFromParagraphs = (paragraphs: string[]) => paragraphs.join("\n\n");

/**
 * Editing decisions: each line is either one from the current version (index) or new. Those whose
 * text changes become "edited by"; new ones are "added by"; those missing were removed.
 */
export function applyDecisionEdits(
  current: VersionDecision[],
  edits: { index: number | null; text: string }[],
  editorId: string,
) {
  let changed = 0;
  let added = 0;
  const kept = new Set<number>();
  const decisions: VersionDecision[] = [];
  for (const edit of edits) {
    const text = edit.text.trim();
    if (!text) continue;
    const before = edit.index === null ? undefined : current[edit.index];
    if (!before || kept.has(edit.index!)) {
      added++;
      decisions.push({ text, speaker: null, startMs: null, origin: "ADDED", byId: editorId });
      continue;
    }
    kept.add(edit.index!);
    if (before.text === text) {
      decisions.push(before);
    } else {
      changed++;
      decisions.push({
        ...before,
        text,
        // One added by hand stays "added"; the others become "edited by".
        origin: before.origin === "ADDED" ? "ADDED" : "EDITED",
        byId: editorId,
      });
    }
  }
  const removed = current.length - kept.size;
  return { decisions, changed, added, removed };
}

/** List of changes in an edit (empty: nothing changed). */
export function editChanges(
  textChanged: boolean,
  counts: { changed: number; added: number; removed: number },
): VersionChange[] {
  const changes: VersionChange[] = [];
  if (textChanged) changes.push({ code: "text" });
  if (counts.changed) changes.push({ code: "decisionsChanged", count: counts.changed });
  if (counts.added) changes.push({ code: "decisionsAdded", count: counts.added });
  if (counts.removed) changes.push({ code: "decisionsRemoved", count: counts.removed });
  return changes;
}

/** Reads the stored content of a version. */
export function contentOf(version: {
  paragraphs: Prisma.JsonValue;
  decisions: Prisma.JsonValue;
  notes: Prisma.JsonValue;
}): VersionContent {
  return {
    paragraphs: (version.paragraphs as string[] | null) ?? [],
    decisions: (version.decisions as VersionDecision[] | null) ?? [],
    notes: (version.notes as VersionNote[] | null) ?? [],
  };
}

/** What writeVersion uses (a transaction, with or without company scope). */
export type VersionDb = Pick<PrismaClient, "summaryVersion" | "decision">;

/**
 * Stores a new version and mirrors the decisions. Rejects (null) if someone created another
 * version after `baseNumber` meanwhile (two people editing at the same time).
 */
export async function writeVersion(
  tx: VersionDb,
  input: {
    companyId: string;
    meetingId: string;
    baseNumber: number;
    authorId: string | null;
    changes: VersionChange[];
    content: VersionContent;
    model?: string | null;
  },
) {
  const last = await tx.summaryVersion.findFirst({
    where: { meetingId: input.meetingId },
    orderBy: { number: "desc" },
    select: { number: true },
  });
  if ((last?.number ?? 0) !== input.baseNumber) return null;
  const number = input.baseNumber + 1;
  await tx.summaryVersion.create({
    data: {
      companyId: input.companyId,
      meetingId: input.meetingId,
      number,
      authorId: input.authorId,
      changes: input.changes as Prisma.InputJsonValue,
      paragraphs: input.content.paragraphs,
      decisions: input.content.decisions as Prisma.InputJsonValue,
      notes: input.content.notes as Prisma.InputJsonValue,
      model: input.model ?? null,
    },
  });
  await tx.decision.deleteMany({ where: { meetingId: input.meetingId } });
  await tx.decision.createMany({
    data: input.content.decisions.map((d, i) => ({
      companyId: input.companyId,
      meetingId: input.meetingId,
      position: i + 1,
      text: d.text,
      speaker: d.speaker,
      startMs: d.startMs,
      origin: d.origin,
      byId: d.byId,
    })),
  });
  return number;
}
