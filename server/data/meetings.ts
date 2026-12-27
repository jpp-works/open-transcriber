import "server-only";
import type {
  MeetingPlatform,
  MeetingSource,
  MeetingStatus,
  Prisma,
} from "@/generated/prisma/client";
import { formatTime } from "@/lib/format/dates";
import type { MemberCtx } from "@/server/auth/context";
import type { ScopedDb } from "./scoped";

// Meetings each person sees: the admin, all; the PM, those of their projects; everyone, those where
// they were present (sent the assistant or are a participant with their email); and those shared
// with them.

export function visibleMeetings(ctx: MemberCtx): Prisma.MeetingWhereInput {
  if (ctx.role === "ADMIN") return {};
  const present: Prisma.MeetingWhereInput[] = [
    { sentById: ctx.memberId },
    { participants: { some: { memberId: ctx.memberId } } },
    { shares: { some: { memberId: ctx.memberId } } },
  ];
  if (ctx.role === "PM" && ctx.managedProjectIds.size > 0) {
    present.push({ projectId: { in: [...ctx.managedProjectIds] } });
  }
  return { OR: present };
}

/**
 * The guided tour's meeting: the most recent ready one with a summary that the person sees,
 * preferably one they can share and export (so the "Share and export" step has something to
 * highlight). Without one, null: the tour highlights History in those steps.
 */
export async function tourMeetingId(db: ScopedDb, ctx: MemberCtx): Promise<string | null> {
  const ready: Prisma.MeetingWhereInput = {
    status: "READY",
    summaryVersions: { some: {} },
  };
  const owned: Prisma.MeetingWhereInput =
    ctx.role === "ADMIN"
      ? {}
      : {
          OR: [
            { sentById: ctx.memberId },
            { participants: { some: { memberId: ctx.memberId } } },
            ...(ctx.role === "PM" && ctx.managedProjectIds.size > 0
              ? [{ projectId: { in: [...ctx.managedProjectIds] } }]
              : []),
          ],
        };
  const orderBy: Prisma.MeetingOrderByWithRelationInput[] = [
    { startAt: { sort: "desc", nulls: "last" } },
    { createdAt: "desc" },
  ];
  for (const where of [owned, visibleMeetings(ctx)]) {
    const meeting = await db.meeting.findFirst({
      where: { AND: [where, ready] },
      orderBy,
      select: { id: true },
    });
    if (meeting) return meeting.id;
  }
  return null;
}

export type ActiveMeeting = {
  id: string;
  title: string;
  platform: MeetingPlatform;
  source: MeetingSource;
  status: MeetingStatus;
  failureCode: string | null;
  createdAt: string;
  /** When it started recording (timer). */
  recordingStartedAt: string | null;
  /**
   * Time booked in the calendar, already formatted ("15:30 – 16:30"); null for those sent by link.
   */
  scheduledTime: string | null;
  /** Can remove the assistant or try again (whoever sent it, the project's PM, the admin). */
  canManage: boolean;
};

/** For how long a failed meeting is shown, for "Try again". */
export const RECENT_FAILURE_MS = 30 * 60 * 1000;

/**
 * "Active assistants" panel: those joining, in the waiting room or recording, and those that
 * failed recently (with "Try again"). Newest to oldest.
 */
export async function loadActiveMeetings(
  db: ScopedDb,
  ctx: MemberCtx,
  now: Date = new Date(),
): Promise<ActiveMeeting[]> {
  const meetings = await db.meeting.findMany({
    where: {
      AND: [
        visibleMeetings(ctx),
        {
          OR: [
            { status: { in: ["WAITING_ROOM", "RECORDING"] } },
            // Scheduled by link: already joining. By the calendar: only when the time comes (until
            // then it appears in the grid, as scheduled).
            { status: "SCHEDULED", source: "LINK" },
            {
              status: "FAILED",
              updatedAt: { gte: new Date(now.getTime() - RECENT_FAILURE_MS) },
              // Removed on purpose: leaves the panel.
              NOT: { failureCode: "removed" },
            },
          ],
        },
      ],
    },
    orderBy: { createdAt: "desc" },
    take: 20,
    include: {
      bots: { orderBy: { createdAt: "desc" }, take: 1, select: { recordingStartedAt: true } },
    },
  });
  return meetings.map((m) => ({
    id: m.id,
    title: m.title,
    platform: m.platform,
    source: m.source,
    status: m.status,
    failureCode: m.failureCode,
    createdAt: m.createdAt.toISOString(),
    recordingStartedAt: m.bots[0]?.recordingStartedAt?.toISOString() ?? null,
    scheduledTime:
      m.source !== "LINK" && m.startAt
        ? [m.startAt, m.endAt]
            .filter((d): d is Date => !!d)
            .map((d) => formatTime(d, ctx.locale, ctx.companyTimeZone))
            .join(" – ")
        : null,
    canManage:
      ctx.role === "ADMIN" ||
      m.sentById === ctx.memberId ||
      (!!m.projectId && ctx.managedProjectIds.has(m.projectId)),
  }));
}
