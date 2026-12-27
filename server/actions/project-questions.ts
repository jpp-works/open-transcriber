"use server";

import * as z from "zod";
import type { Prisma } from "@/generated/prisma/client";
import type { MemberCtx } from "@/server/auth/context";
import { getActionCtx } from "@/server/auth/session";
import { lockMeeting } from "@/server/calendars/locks";
import { forCompany, prisma } from "@/server/data/db";
import { meetingAccess } from "@/server/meetings/access";
import {
  applyProjectSharing,
  currentBrief,
  questionOpen,
  type Question,
} from "@/server/meetings/project-questions";
import { emailMeeting } from "@/server/meetings/share-email";
import { scheduleSummary } from "@/server/meetings/summary-runner";
import { warnByEmail } from "@/server/notifications/email-warning";

// The two questions after choosing the project of an already summarised meeting
// (server/meetings/project-questions.ts). Only the person who chose the project answers, while they
// can edit and share the meeting, it is still in that project and the question has no answer. Each
// answer, "yes" or "no", goes into the activity log.

const answerSchema = z.object({
  meetingId: z.string().min(1).max(64),
  projectId: z.string().min(1).max(64),
});
const declineSchema = answerSchema.extend({ question: z.enum(["regenerate", "sharing"]) });

type Failure = { ok: false; error: "invalidInput" | "notFound" | "forbidden" | "invalidState" };
type Answer = z.infer<typeof answerSchema>;

async function memberCtx(): Promise<MemberCtx | null> {
  const ctx = await getActionCtx();
  return ctx?.kind === "member" ? ctx : null;
}

/** Can answer: sees the meeting, can edit it and share it. */
async function allowed(ctx: MemberCtx, meetingId: string) {
  const access = await meetingAccess(forCompany(ctx.companyId), ctx, meetingId);
  if (!access) return "notFound" as const;
  if (!access.canEdit || !access.canShare) return "forbidden" as const;
  return null;
}

/**
 * Runs `run` with the meeting locked, if the question is open for this person and the meeting is
 * still in the project (with the summary done, when `needDone`). Logs the answer.
 */
async function answer<T>(
  ctx: MemberCtx,
  input: Answer,
  question: Question,
  reply: "yes" | "no",
  run: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<{ ok: true; value: T } | Failure> {
  const denied = await allowed(ctx, input.meetingId);
  if (denied) return { ok: false, error: denied };
  const done = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await lockMeeting(tx, input.meetingId);
    const meeting = await tx.meeting.findFirst({
      where: { id: input.meetingId, companyId: ctx.companyId },
      select: { projectId: true, summaryState: true },
    });
    if (meeting?.projectId !== input.projectId) return null;
    if (reply === "yes" && meeting.summaryState !== "DONE") return null;
    const open = await questionOpen(
      tx,
      { ...input, companyId: ctx.companyId, userId: ctx.userId },
      question,
    );
    if (!open) return null;
    const value = await run(tx);
    if (value === null) return null;
    // The same record audit() writes, but in the locked transaction (without the company filter).
    await tx.auditLog.create({
      data: {
        companyId: ctx.companyId,
        actorUserId: ctx.userId,
        entityType: "Meeting",
        entityId: input.meetingId,
        action: "meeting.projectQuestion",
        after: {
          projectId: input.projectId,
          question,
          answer: reply,
          ...(value && typeof value === "object" && "counts" in value
            ? (value as { counts: Record<string, number> }).counts
            : {}),
        },
      },
    });
    return { value };
  });
  return done ? { ok: true, value: done.value } : { ok: false, error: "invalidState" };
}

/** "Generate again with the project context": new version; tasks and title stay. */
export async function regenerateWithProjectContextAction(
  input: unknown,
): Promise<{ ok: true } | Failure> {
  const ctx = await memberCtx();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = answerSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalidInput" };
  const { meetingId, projectId } = parsed.data;
  const result = await answer(ctx, parsed.data, "regenerate", "yes", async (tx) => {
    if (!(await currentBrief(ctx.companyId, projectId))) return null;
    await tx.meeting.update({
      where: { id: meetingId },
      // The title stays: the AI only proposes one when the current one is provisional.
      data: {
        summaryState: "PENDING",
        summaryStateAt: new Date(),
        summaryAttempts: 0,
        titleIsDefault: false,
      },
    });
    return true;
  });
  if (!result.ok) return result;
  scheduleSummary(meetingId);
  return { ok: true };
}

/**
 * "Apply this project's auto-sharing": only the project's rules, on behalf of whoever answered.
 */
export async function applyProjectSharingAction(
  input: unknown,
): Promise<{ ok: true; colleagues: number; emails: number } | Failure> {
  const ctx = await memberCtx();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = answerSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalidInput" };
  const { meetingId } = parsed.data;
  const result = await answer(ctx, parsed.data, "sharing", "yes", async (tx) => {
    const shared = await applyProjectSharing(tx, meetingId, ctx.memberId);
    const emails = shared.external.reduce((n, group) => n + group.emails.length, 0);
    return { shared, counts: { colleagues: shared.memberIds.length, emails } };
  });
  if (!result.ok) return result;
  const { shared, counts } = result.value;
  if (shared.memberIds.length) warnByEmail(shared.memberIds);
  for (const group of shared.external) {
    try {
      await emailMeeting({
        companyId: ctx.companyId,
        meetingId,
        emails: group.emails,
        include: group.include,
        sharer: { memberId: ctx.memberId, name: ctx.name, email: ctx.email },
        locale: ctx.locale,
        timeZone: ctx.companyTimeZone,
        automatic: true,
      });
    } catch (error) {
      console.error(`Project sharing by email of meeting ${meetingId} failed.`, error);
    }
  }
  return { ok: true, ...counts };
}

/** "No" (or closing the question): only logged. Valid while the summary is being generated. */
export async function declineProjectQuestionAction(
  input: unknown,
): Promise<{ ok: true } | Failure> {
  const ctx = await memberCtx();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = declineSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalidInput" };
  const { question, ...ids } = parsed.data;
  const result = await answer(ctx, ids, question, "no", async () => true);
  return result.ok ? { ok: true } : result;
}

/** The summary's status, so the sharing question waits for the new version. */
export async function summaryStateAction(
  meetingId: unknown,
): Promise<{ ok: true; state: "PENDING" | "GENERATING" | "DONE" | "FAILED" } | Failure> {
  const ctx = await memberCtx();
  if (!ctx) return { ok: false, error: "forbidden" };
  const id = z.string().min(1).max(64).safeParse(meetingId);
  if (!id.success) return { ok: false, error: "invalidInput" };
  const denied = await allowed(ctx, id.data);
  if (denied) return { ok: false, error: denied };
  const meeting = await forCompany(ctx.companyId).meeting.findFirst({
    where: { id: id.data },
    select: { summaryState: true },
  });
  if (!meeting) return { ok: false, error: "notFound" };
  return { ok: true, state: meeting.summaryState as "PENDING" | "GENERATING" | "DONE" | "FAILED" };
}
