import "server-only";
import type { MeetingStatus } from "@/generated/prisma/client";
import { addDays, isIsoDate, zonedInstant, type IsoDate } from "@/lib/dates";
import type { MemberCtx } from "@/server/auth/context";
import { parseMeetingUrl } from "@/server/meetings/platform";
import { visibleMeetings } from "./meetings";
import type { ProjectOption } from "./projects";
import type { ScopedDb } from "./scoped";

// Calendar › weekly grid: the events of the person's own calendar and the meetings they can already
// see (by link, invitation or shared). Nobody sees other people's calendars, not even the admin.

export type AgendaState =
  "scheduled" | "waiting" | "recording" | "processing" | "ready" | "failed" | "none";

export type AgendaItem = {
  key: string;
  title: string;
  start: string;
  end: string;
  state: AgendaState;
  /** Meeting (opens if the person can see it). */
  meetingId: string | null;
  canOpen: boolean;
  /** Calendar event without an assistant, with a link, still to happen. */
  sendEventId: string | null;
  /** Assistant scheduled from the calendar that the person can cancel. */
  canCancel: boolean;
  /** Event without a meeting link (the assistant cannot join). */
  noLink: boolean;
  /** Project of the scheduled meeting (only for those who can choose it here). */
  project: ProjectOption | null;
  /**
   * Choose the project before the meeting: whoever can cancel the assistant. Says which list to
   * use: that of whoever sent it, or that of a PM who did not send it.
   */
  projectChoice: "present" | "managed" | null;
};

const STATE: Record<MeetingStatus, AgendaState> = {
  SCHEDULED: "scheduled",
  WAITING_ROOM: "waiting",
  RECORDING: "recording",
  PROCESSING: "processing",
  READY: "ready",
  FAILED: "failed",
};

/** Monday of a day's week (YYYY-MM-DD). */
export function mondayOf(day: IsoDate): IsoDate {
  const weekday = new Date(`${day}T12:00:00Z`).getUTCDay() || 7;
  return addDays(day, -(weekday - 1));
}

/** The requested week (?semana=YYYY-MM-DD) or today's, in the company's time zone. */
export function resolveWeek(value: unknown, timeZone: string, now = new Date()): IsoDate {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone }).format(now);
  return mondayOf(typeof value === "string" && isIsoDate(value) ? value : today);
}

export async function loadAgendaWeek(
  db: ScopedDb,
  ctx: MemberCtx,
  monday: IsoDate,
  now: Date = new Date(),
): Promise<AgendaItem[]> {
  const from = zonedInstant(monday, "00:00", ctx.companyTimeZone);
  const to = zonedInstant(addDays(monday, 5), "00:00", ctx.companyTimeZone);

  const project = { select: { id: true, code: true, name: true } } as const;
  const [events, meetings] = await Promise.all([
    db.calendarEvent.findMany({
      where: {
        isDeleted: false,
        startAt: { gte: from, lt: to },
        calendar: { memberId: ctx.memberId, status: "CONNECTED" },
      },
      include: { meeting: { include: { project } } },
      orderBy: { startAt: "asc" },
    }),
    db.meeting.findMany({
      where: {
        AND: [
          visibleMeetings(ctx),
          {
            OR: [
              { startAt: { gte: from, lt: to } },
              // By link, before recording starts: no start time yet.
              { startAt: null, createdAt: { gte: from, lt: to } },
            ],
          },
          // Removed from the waiting room on purpose: not kept in the grid. (A NOT alone would also
          // exclude those without a reason: in SQL, comparing with null is never true.)
          { OR: [{ failureCode: null }, { failureCode: { not: "removed" } }] },
        ],
      },
      select: { id: true },
    }),
  ]);
  const visible = new Set(meetings.map((m) => m.id));
  const manage = (m: { sentById: string; projectId: string | null }) =>
    ctx.role === "ADMIN" ||
    m.sentById === ctx.memberId ||
    (!!m.projectId && ctx.managedProjectIds.has(m.projectId));

  const choice = (canCancel: boolean, m: { sentById: string; project: ProjectOption | null }) => ({
    canCancel,
    project: canCancel ? m.project : null,
    projectChoice: !canCancel
      ? null
      : m.sentById === ctx.memberId
        ? ("present" as const)
        : ("managed" as const),
  });

  const items: AgendaItem[] = [];
  const shown = new Set<string>();
  for (const event of events) {
    const meeting = event.meeting;
    if (meeting) shown.add(meeting.id);
    const link = event.meetingUrl ? parseMeetingUrl(event.meetingUrl) : null;
    const future = event.endAt.getTime() > now.getTime();
    items.push({
      key: `e-${event.id}`,
      title: event.title,
      start: event.startAt.toISOString(),
      end: event.endAt.toISOString(),
      state: meeting ? STATE[meeting.status] : "none",
      meetingId: meeting?.id ?? null,
      canOpen: !!meeting && visible.has(meeting.id),
      sendEventId: !meeting && link && future ? event.id : null,
      noLink: !link,
      ...(meeting
        ? choice(meeting.status === "SCHEDULED" && manage(meeting), meeting)
        : { canCancel: false, project: null, projectChoice: null }),
    });
  }

  const rest = await db.meeting.findMany({
    where: { id: { in: [...visible].filter((id) => !shown.has(id)) } },
    include: { project },
  });
  for (const meeting of rest) {
    const start = meeting.startAt ?? meeting.createdAt;
    // Without a known end: until now (recording) or half an hour.
    const end =
      meeting.endAt ??
      (meeting.status === "RECORDING"
        ? new Date(Math.max(now.getTime(), start.getTime() + 15 * 60_000))
        : new Date(start.getTime() + 30 * 60_000));
    items.push({
      key: `m-${meeting.id}`,
      title: meeting.title,
      start: start.toISOString(),
      end: end.toISOString(),
      state: STATE[meeting.status],
      meetingId: meeting.id,
      canOpen: true,
      sendEventId: null,
      noLink: false,
      ...choice(
        meeting.status === "SCHEDULED" && meeting.source !== "LINK" && manage(meeting),
        meeting,
      ),
    });
  }
  return items.sort((a, b) => a.start.localeCompare(b.start));
}
