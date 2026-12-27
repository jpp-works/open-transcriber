"use server";

import { meetingProjectSchema, shareSchema } from "@/lib/schemas/meeting";
import type { MemberCtx } from "@/server/auth/context";
import { getActionCtx } from "@/server/auth/session";
import { lockMeeting } from "@/server/calendars/locks";
import { audit } from "@/server/data/audit";
import { forCompany } from "@/server/data/db";
import { checkProjectChoice } from "@/server/data/projects";
import { meetingAccess } from "@/server/meetings/access";
import { projectQuestions, type ProjectQuestions } from "@/server/meetings/project-questions";
import { emailMeeting } from "@/server/meetings/share-email";
import { warnByEmail } from "@/server/notifications/email-warning";

// Share a meeting: colleagues get the meeting in their account, with the included parts, and a
// notification; external emails get the current summary by email, with replies going to whoever
// shared it. Allowed for attendees, the project's PM and the admin.

export type ShareError = "invalidInput" | "notFound" | "forbidden" | "emailFailed";
export type ShareResult =
  { ok: true; members: number; emails: number } | { ok: false; error: ShareError };

async function memberCtx(): Promise<MemberCtx | null> {
  const ctx = await getActionCtx();
  return ctx?.kind === "member" ? ctx : null;
}

export async function shareMeetingAction(input: unknown): Promise<ShareResult> {
  const ctx = await memberCtx();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = shareSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalidInput" };
  const { meetingId, include } = parsed.data;
  const db = forCompany(ctx.companyId);
  const access = await meetingAccess(db, ctx, meetingId);
  if (!access) return { ok: false, error: "notFound" };
  if (!access.canShare) return { ok: false, error: "forbidden" };

  // A colleague's email counts as the colleague (they get it in their account, not by email).
  const emails = [...new Set(parsed.data.emails.map((e) => e.trim().toLowerCase()))];
  const colleagues = await db.member.findMany({
    where: {
      status: "ACTIVE",
      OR: [{ id: { in: parsed.data.memberIds } }, { user: { email: { in: emails } } }],
    },
    select: { id: true, user: { select: { email: true } } },
  });
  if (colleagues.length < new Set(parsed.data.memberIds).size) {
    return { ok: false, error: "invalidInput" };
  }
  const colleagueEmails = new Set(colleagues.map((c) => c.user.email));
  const external = emails.filter((e) => !colleagueEmails.has(e));
  const memberIds = colleagues.map((c) => c.id).filter((id) => id !== ctx.memberId);
  const meeting = access.meeting;

  const newlyShared = await db.$transaction(async (tx) => {
    const existing = await tx.meetingShare.findMany({
      where: { meetingId, memberId: { in: memberIds } },
    });
    const byMember = new Map(existing.map((s) => [s.memberId, s]));
    for (const memberId of memberIds) {
      const before = byMember.get(memberId);
      if (before) {
        // Sharing again only adds parts, never removes them.
        await tx.meetingShare.update({
          where: { id: before.id },
          data: {
            includeSummary: before.includeSummary || include.summary,
            includeTasks: before.includeTasks || include.tasks,
            includeTranscript: before.includeTranscript || include.transcript,
          },
        });
      } else {
        await tx.meetingShare.create({
          data: {
            companyId: ctx.companyId,
            meetingId,
            memberId,
            sharedById: ctx.memberId,
            includeSummary: include.summary,
            includeTasks: include.tasks,
            includeTranscript: include.transcript,
          },
        });
      }
    }
    const fresh = memberIds.filter((id) => !byMember.has(id));
    await tx.notification.createMany({
      data: fresh.map((recipientId) => ({
        companyId: ctx.companyId,
        recipientId,
        type: "MEETING_SHARED" as const,
        entityType: "Meeting",
        entityId: meetingId,
        data: { by: ctx.memberId, meeting: meeting.title },
      })),
    });
    await audit(tx, ctx, {
      entityType: "Meeting",
      entityId: meetingId,
      action: "meeting.shared",
      after: { memberIds, emails: external, include },
    });
    return fresh;
  });
  warnByEmail(newlyShared);

  if (external.length > 0) {
    try {
      await emailMeeting({
        companyId: ctx.companyId,
        meetingId,
        emails: external,
        include,
        sharer: { memberId: ctx.memberId, name: ctx.name, email: ctx.email },
        locale: ctx.locale,
        timeZone: ctx.companyTimeZone,
      });
    } catch (error) {
      console.error(`Sharing meeting ${meetingId} by email failed.`, error);
      return { ok: false, error: "emailFailed" };
    }
  }
  return { ok: true, members: memberIds.length, emails: external.length };
}

/**
 * A meeting's project (meetings sent by link choose it here). Changes who sees it (the new
 * project's PM); goes into the activity log, without a summary version. Each person only chooses
 * the projects they can access (projectChoice). After the summary, returns the questions to ask
 * (generate again with the brief, the project's auto-sharing).
 */
export async function setMeetingProjectAction(
  input: unknown,
): Promise<
  | { ok: true; questions?: ProjectQuestions | null }
  | { ok: false; error: "invalidInput" | "notFound" | "forbidden" }
> {
  const ctx = await memberCtx();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = meetingProjectSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalidInput" };
  const db = forCompany(ctx.companyId);
  const access = await meetingAccess(db, ctx, parsed.data.meetingId);
  if (!access) return { ok: false, error: "notFound" };
  if (!access.canEdit) return { ok: false, error: "forbidden" };
  const projectId = parsed.data.projectId || null;
  if (projectId === access.meeting.projectId) return { ok: true };
  const allowed = await checkProjectChoice(db, ctx, access.relation, projectId);
  if (allowed !== "ok") {
    return { ok: false, error: allowed === "notFound" ? "invalidInput" : "forbidden" };
  }
  const meetingId = access.meeting.id;
  const saved = await db.$transaction(async (tx) => {
    await lockMeeting(tx, meetingId);
    // The calendar events of this occurrence store the project (server/calendars/sync.ts): the
    // meeting's own, in every calendar, and those at the same time and link that are without it. If
    // the time is changing right now, waits and re-reads the meeting. (Direct SQL: the company is
    // written out, because the automatic filter does not apply.)
    const events = await tx.$queryRaw<{ id: string }[]>`
      select e.id from "CalendarEvent" e
      where e."companyId" = ${ctx.companyId}
        and (
          e."meetingId" = ${meetingId}
          or (
            e."meetingId" is null
            and exists (
              select 1 from "CalendarEvent" linked
              where linked."companyId" = e."companyId"
                and linked."meetingId" = ${meetingId}
                and linked."startAt" = e."startAt"
                and linked."meetingUrl" = e."meetingUrl"
            )
          )
        )
      order by e.id
      for update of e`;
    const before = await tx.meeting.findFirst({
      where: { id: meetingId },
      select: { projectId: true },
    });
    if (!before) return false;
    await tx.meeting.update({ where: { id: meetingId }, data: { projectId } });
    await tx.calendarEvent.updateMany({
      where: { id: { in: events.map((e) => e.id) } },
      // The meeting it came from: matters for loose events (the others have it in meetingId).
      data: { projectId, fromMeetingId: projectId && meetingId },
    });
    // The meeting's tasks follow the project.
    await tx.task.updateMany({ where: { meetingId }, data: { projectId } });
    await audit(tx, ctx, {
      entityType: "Meeting",
      entityId: meetingId,
      action: "meeting.project",
      before: { projectId: before.projectId },
      after: { projectId },
    });
    return true;
  });
  if (!saved) return { ok: false, error: "notFound" };
  // Only those who can share get the sharing question (whoever edits can also share).
  const questions = access.canShare
    ? await projectQuestions(ctx.companyId, meetingId, projectId)
    : null;
  return questions ? { ok: true, questions } : { ok: true };
}
