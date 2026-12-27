"use server";

import * as z from "zod";
import type { Prisma } from "@/generated/prisma/client";
import {
  noteEditSchema,
  noteRemoveSchema,
  noteSchema,
  restoreSchema,
  summaryEditSchema,
} from "@/lib/schemas/meeting";
import type { MemberCtx } from "@/server/auth/context";
import { can } from "@/server/auth/permissions";
import { getActionCtx } from "@/server/auth/session";
import { audit } from "@/server/data/audit";
import { forCompany } from "@/server/data/db";
import type { ScopedDb } from "@/server/data/scoped";
import { meetingAccess, meetingAudience } from "@/server/meetings/access";
import { scheduleSummary } from "@/server/meetings/summary-runner";
import {
  applyDecisionEdits,
  contentOf,
  editChanges,
  paragraphsFromText,
  writeVersion,
  type VersionChange,
  type VersionDb,
  type VersionContent,
} from "@/server/meetings/versions";
import { warnByEmail } from "@/server/notifications/email-warning";

// General summary: a single summary with versions. Edit the text and decisions, add notes, restore
// a version and, when Claude failed, generate again. Allowed for those who can share: admin, the
// project's PM, attendees. Every change creates a new version and notifies those with access,
// except the editor.

export type SummaryError =
  "invalidInput" | "notFound" | "forbidden" | "invalidState" | "conflict" | "noChange";

export type SummaryActionResult =
  { ok: true; number?: number } | { ok: false; error: SummaryError };

async function memberCtx(): Promise<MemberCtx | null> {
  const ctx = await getActionCtx();
  return ctx?.kind === "member" ? ctx : null;
}

/** The meeting, if the person can edit it; otherwise the error to return. */
async function editable(db: ScopedDb, ctx: MemberCtx, meetingId: string) {
  const access = await meetingAccess(db, ctx, meetingId);
  if (!access) return { error: "notFound" as const };
  if (!access.canEdit) return { error: "forbidden" as const };
  // While the AI is writing a new version (project chosen after the summary) there is no editing:
  // the AI version would land on top and the edit would be lost.
  const state = await db.meeting.findFirst({
    where: { id: meetingId },
    select: { summaryState: true },
  });
  if (state?.summaryState === "PENDING" || state?.summaryState === "GENERATING") {
    return { error: "invalidState" as const };
  }
  return { meeting: access.meeting };
}

/** Unique key error: another version with the same number came in at the same time. */
const isUniqueViolation = (error: unknown) =>
  typeof error === "object" && error !== null && "code" in error && error.code === "P2002";

/**
 * Stores the new version (if nobody created another meanwhile), logs it and notifies those with
 * access to the meeting, except the editor.
 */
async function saveVersion(
  db: ScopedDb,
  ctx: MemberCtx,
  meeting: { id: string; title: string },
  baseNumber: number,
  changes: VersionChange[],
  content: VersionContent,
): Promise<SummaryActionResult> {
  let number: number | null;
  let audience: string[] = [];
  try {
    number = await db.$transaction(async (tx) => {
      // The company-scoped client has the same methods (the scope adds the companyId).
      const created = await writeVersion(tx as unknown as VersionDb, {
        companyId: ctx.companyId,
        meetingId: meeting.id,
        baseNumber,
        authorId: ctx.memberId,
        changes,
        content,
      });
      if (created === null) return null;
      await audit(tx, ctx, {
        entityType: "Meeting",
        entityId: meeting.id,
        action: "summary.version",
        after: { number: created, changes } as Prisma.InputJsonValue,
      });
      audience = (await meetingAudience(tx as unknown as ScopedDb, meeting.id)).filter(
        (id) => id !== ctx.memberId,
      );
      await tx.notification.createMany({
        data: audience.map((recipientId) => ({
          companyId: ctx.companyId,
          recipientId,
          type: "SUMMARY_UPDATED" as const,
          entityType: "Meeting",
          entityId: meeting.id,
          data: { by: ctx.memberId, meeting: meeting.title, changes } as Prisma.InputJsonValue,
        })),
      });
      return created;
    });
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, error: "conflict" };
    throw error;
  }
  if (number === null) return { ok: false, error: "conflict" };
  warnByEmail(audience);
  return { ok: true, number };
}

/** The current version (number and content); null if there is no summary yet. */
async function currentVersion(db: ScopedDb, meetingId: string) {
  const version = await db.summaryVersion.findFirst({
    where: { meetingId },
    orderBy: { number: "desc" },
  });
  return version ? { number: version.number, content: contentOf(version) } : null;
}

/** "Save changes": the text (paragraphs) and decisions as they should end up. */
export async function saveSummaryEditAction(input: unknown): Promise<SummaryActionResult> {
  const ctx = await memberCtx();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = summaryEditSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalidInput" };
  const db = forCompany(ctx.companyId);
  const found = await editable(db, ctx, parsed.data.meetingId);
  if ("error" in found) return { ok: false, error: found.error! };
  const current = await currentVersion(db, parsed.data.meetingId);
  if (!current) return { ok: false, error: "invalidState" };
  if (current.number !== parsed.data.baseNumber) return { ok: false, error: "conflict" };

  const paragraphs = paragraphsFromText(parsed.data.text);
  const edits = applyDecisionEdits(current.content.decisions, parsed.data.decisions, ctx.memberId);
  const textChanged = JSON.stringify(paragraphs) !== JSON.stringify(current.content.paragraphs);
  const changes = editChanges(textChanged, edits);
  if (changes.length === 0) return { ok: false, error: "noChange" };
  return saveVersion(db, ctx, found.meeting, current.number, changes, {
    ...current.content,
    paragraphs,
    decisions: edits.decisions,
  });
}

/** "Save note": adds a note (new version). */
export async function addNoteAction(input: unknown): Promise<SummaryActionResult> {
  const ctx = await memberCtx();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = noteSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalidInput" };
  const db = forCompany(ctx.companyId);
  const found = await editable(db, ctx, parsed.data.meetingId);
  if ("error" in found) return { ok: false, error: found.error! };
  const current = await currentVersion(db, parsed.data.meetingId);
  if (!current) return { ok: false, error: "invalidState" };
  if (current.number !== parsed.data.baseNumber) return { ok: false, error: "conflict" };
  return saveVersion(db, ctx, found.meeting, current.number, [{ code: "note" }], {
    ...current.content,
    notes: [
      ...current.content.notes,
      { text: parsed.data.text, byId: ctx.memberId, at: new Date().toISOString() },
    ],
  });
}

/**
 * Edit or remove a note of the current version: each person edits and removes their own; the admin
 * and the project's PM can also remove other people's. The note's author is read from the stored
 * version, never from what the browser sends. The new version lacks the removed note; the previous
 * ones stay as they were.
 */
async function changeNote(
  action: "meeting.note.edit" | "meeting.note.remove",
  input: { meetingId: string; baseNumber: number; index: number },
  apply: (
    notes: VersionContent["notes"],
    ctx: MemberCtx,
  ) => { notes: VersionContent["notes"]; change: VersionChange } | null,
): Promise<SummaryActionResult> {
  const ctx = await memberCtx();
  if (!ctx) return { ok: false, error: "forbidden" };
  const db = forCompany(ctx.companyId);
  const access = await meetingAccess(db, ctx, input.meetingId);
  if (!access) return { ok: false, error: "notFound" };
  if (!access.canEdit) return { ok: false, error: "forbidden" };
  const current = await currentVersion(db, input.meetingId);
  if (!current) return { ok: false, error: "invalidState" };
  if (current.number !== input.baseNumber) return { ok: false, error: "conflict" };
  const note = current.content.notes[input.index];
  if (!note) return { ok: false, error: "conflict" };
  const scope = {
    projectId: access.meeting.projectId,
    meeting: access.relation,
    noteAuthorId: note.byId,
  };
  if (!can(ctx, action, scope)) return { ok: false, error: "forbidden" };
  const result = apply(current.content.notes, ctx);
  if (!result) return { ok: false, error: "noChange" };
  return saveVersion(db, ctx, access.meeting, current.number, [result.change], {
    ...current.content,
    notes: result.notes,
  });
}

/** "Edit" a note (author only): new version with the new text and "edited". */
export async function editNoteAction(input: unknown): Promise<SummaryActionResult> {
  const parsed = noteEditSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalidInput" };
  const { index, text } = parsed.data;
  return changeNote("meeting.note.edit", parsed.data, (notes) =>
    notes[index]!.text === text
      ? null
      : {
          notes: notes.map((n, i) =>
            i === index ? { ...n, text, editedAt: new Date().toISOString() } : n,
          ),
          change: { code: "noteEdited" },
        },
  );
}

/** "Remove" a note (confirmed on screen): new version without it. */
export async function removeNoteAction(input: unknown): Promise<SummaryActionResult> {
  const parsed = noteRemoveSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalidInput" };
  return changeNote("meeting.note.remove", parsed.data, (notes) => ({
    notes: notes.filter((_, i) => i !== parsed.data.index),
    change: { code: "noteRemoved" },
  }));
}

/** "Restore": creates a new version with the content of an old one (those in between stay). */
export async function restoreVersionAction(input: unknown): Promise<SummaryActionResult> {
  const ctx = await memberCtx();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = restoreSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalidInput" };
  const db = forCompany(ctx.companyId);
  const found = await editable(db, ctx, parsed.data.meetingId);
  if ("error" in found) return { ok: false, error: found.error! };
  const current = await currentVersion(db, parsed.data.meetingId);
  if (!current) return { ok: false, error: "invalidState" };
  if (current.number !== parsed.data.baseNumber) return { ok: false, error: "conflict" };
  if (parsed.data.number >= current.number) return { ok: false, error: "invalidState" };
  const old = await db.summaryVersion.findFirst({
    where: { meetingId: parsed.data.meetingId, number: parsed.data.number },
  });
  if (!old) return { ok: false, error: "notFound" };
  return saveVersion(
    db,
    ctx,
    found.meeting,
    current.number,
    [{ code: "restored", number: old.number }],
    contentOf(old),
  );
}

/** "Regenerate" when the summary could not be generated (3 failed attempts). */
export async function regenerateSummaryAction(meetingId: unknown): Promise<SummaryActionResult> {
  const ctx = await memberCtx();
  if (!ctx) return { ok: false, error: "forbidden" };
  const id = z.string().min(1).safeParse(meetingId);
  if (!id.success) return { ok: false, error: "notFound" };
  const db = forCompany(ctx.companyId);
  const found = await editable(db, ctx, id.data);
  if ("error" in found) return { ok: false, error: found.error! };
  // Only after giving up; while it is pending or being generated there is nothing to do.
  const reset = await db.meeting.updateMany({
    where: { id: id.data, summaryState: "FAILED" },
    data: { summaryState: "PENDING", summaryStateAt: new Date(), summaryAttempts: 0 },
  });
  if (reset.count === 0) return { ok: false, error: "invalidState" };
  await audit(db, ctx, { entityType: "Meeting", entityId: id.data, action: "summary.regenerate" });
  scheduleSummary(id.data);
  return { ok: true };
}
