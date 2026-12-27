import "server-only";
import type { MemberCtx } from "@/server/auth/context";
import { can, type MeetingRelation } from "@/server/auth/permissions";
import { visibleMeetings } from "@/server/data/meetings";
import type { ScopedDb } from "@/server/data/scoped";

// Access of the person in the session to a meeting: present, shared with them, or admin / the
// project's PM. Anyone it was only shared with sees the included parts and cannot share, edit or
// create tasks.

export type MeetingParts = { summary: boolean; tasks: boolean; transcript: boolean };

const ALL: MeetingParts = { summary: true, tasks: true, transcript: true };

export async function meetingAccess(db: ScopedDb, ctx: MemberCtx, meetingId: string) {
  const meeting = await db.meeting.findFirst({
    where: { AND: [{ id: meetingId }, visibleMeetings(ctx)] },
    include: {
      participants: { select: { memberId: true } },
      shares: { where: { memberId: ctx.memberId } },
    },
  });
  if (!meeting) return null;
  const share = meeting.shares[0] ?? null;
  const present =
    meeting.sentById === ctx.memberId ||
    meeting.participants.some((p) => p.memberId === ctx.memberId);
  const relation: MeetingRelation = present ? "present" : share ? "shared" : "none";
  const scope = { projectId: meeting.projectId, meeting: relation };
  const canEdit = can(ctx, "meeting.edit", scope);
  return {
    meeting,
    relation,
    share,
    canEdit,
    canShare: can(ctx, "meeting.share", scope),
    canCreateTask: can(ctx, "task.create", scope),
    // Whoever can edit sees everything; whoever it was shared with, the included parts.
    parts:
      canEdit || !share
        ? ALL
        : {
            summary: share.includeSummary,
            tasks: share.includeTasks,
            transcript: share.includeTranscript,
          },
  };
}

/**
 * Who is notified of a new version: the attendees, the colleagues it was shared with and the
 * project's PMs, if active. Admins only if they were present.
 */
export async function meetingAudience(db: ScopedDb, meetingId: string) {
  const meeting = await db.meeting.findFirstOrThrow({
    where: { id: meetingId },
    select: {
      sentById: true,
      participants: { select: { memberId: true } },
      shares: { select: { memberId: true } },
      project: { select: { managers: { select: { memberId: true } } } },
    },
  });
  const ids = new Set([
    meeting.sentById,
    ...meeting.participants.map((p) => p.memberId).filter((id): id is string => !!id),
    ...meeting.shares.map((s) => s.memberId),
    ...(meeting.project?.managers.map((m) => m.memberId) ?? []),
  ]);
  const active = await db.member.findMany({
    where: { id: { in: [...ids] }, status: "ACTIVE" },
    select: { id: true },
  });
  return active.map((m) => m.id);
}
