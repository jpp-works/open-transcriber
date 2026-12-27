import * as z from "zod";

// Edit the summary, notes, restore versions and share, in the browser and on the server. The
// messages are translation keys (Meeting.errors.*).

/**
 * Number of the current version when editing started: if there is another by now, it is rejected.
 */
const base = { meetingId: z.string().min(1), baseNumber: z.number().int().min(0) };

export const summaryEditSchema = z.object({
  ...base,
  /** Paragraphs separated by a blank line. */
  text: z.string().max(20_000, { error: "textTooLong" }),
  decisions: z
    .array(
      z.object({
        /** Position in the current version (0, 1, …) or null for a new decision. */
        index: z.number().int().min(0).nullable(),
        text: z.string().max(500, { error: "decisionTooLong" }),
      }),
    )
    .max(100),
});

export type SummaryEdit = z.infer<typeof summaryEditSchema>;

export const noteSchema = z.object({
  ...base,
  text: z.string().trim().min(1, { error: "noteEmpty" }).max(2000, { error: "noteTooLong" }),
});

/**
 * A note of the current version, by position (0, 1, …); baseNumber guarantees it is the same one.
 */
const noteIndex = { index: z.number().int().min(0).max(1000) };

export const noteEditSchema = z.object({ ...noteSchema.shape, ...noteIndex });

export const noteRemoveSchema = z.object({ ...base, ...noteIndex });

export const restoreSchema = z.object({ ...base, number: z.number().int().min(1) });

export const shareSchema = z
  .object({
    meetingId: z.string().min(1),
    memberIds: z.array(z.string().min(1)).max(50),
    emails: z.array(z.email().max(254)).max(20),
    include: z.object({ summary: z.boolean(), tasks: z.boolean(), transcript: z.boolean() }),
  })
  .refine((v) => v.memberIds.length + v.emails.length > 0, { error: "noRecipients" })
  .refine((v) => v.include.summary || v.include.tasks || v.include.transcript, {
    error: "nothingIncluded",
  });

export type ShareInput = z.infer<typeof shareSchema>;

export const meetingProjectSchema = z.object({
  meetingId: z.string().min(1),
  /** Empty: no project. */
  projectId: z.string(),
});

/** Link a participant without an email to a colleague, or undo it. */
export const associateParticipantSchema = z.object({
  meetingId: z.string().min(1),
  participantId: z.string().min(1),
  memberId: z.string().min(1),
});

export const dissociateParticipantSchema = z.object({
  meetingId: z.string().min(1),
  participantId: z.string().min(1),
});

/** Admin → Users: remove a stored link. */
export const removeAliasSchema = z.object({ aliasId: z.string().min(1) });
