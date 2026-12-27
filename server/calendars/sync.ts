import type {
  CalendarConnection,
  CalendarEvent,
  Prisma,
  PrismaClient,
} from "@/generated/prisma/client";
import { senderCanChoose } from "@/server/data/projects";
import type {
  RecallCalendarClient,
  RecallClient,
  RecallWebhook,
} from "@/server/integrations/recall/types";
import { effectiveSettings } from "@/server/meetings/defaults";
import { parseMeetingUrl } from "@/server/meetings/platform";
import { readRaw } from "./events";
import { lockMeeting } from "./locks";

// Connected calendars (Calendar V2): Recall.ai says when events change (calendar.sync_events) and
// the app copies them, and decides for each event whether there is an assistant. Assistant account
// (invitations): always. A person's calendar: if "Join automatically" is on in the company, or if
// someone asked for it on that event ("Send assistant"); never if someone cancelled it. The
// assistant is scheduled with the key company + start + link: the same event in several calendars
// of the company has a single assistant (and a single meeting). When the event changes time it is
// scheduled again; when it is deleted, the scheduled meeting disappears. Project: chosen per
// occurrence, before the meeting. An event linked to a meeting always has its project; when the
// meeting goes and is created again (time change, cancel and send again), the project comes from
// the event. After a cancellation, only if whoever sends again has access to it; otherwise there is
// no project. A meeting created with an inherited project logs which meeting it came from. Which
// meetings go: only scheduled ones where no assistant ever started. If one already failed and
// someone pressed "Try again", the meeting stays: the repeated assistant is removed and it goes
// back to Failed.

type Tx = Prisma.TransactionClient;

export type CalendarDeps = {
  db: PrismaClient;
  calendar: RecallCalendarClient & RecallClient;
  now: () => Date;
};

/** The assistant joins a few minutes early (recommended by Recall.ai). */
export const JOIN_EARLY_MS = 2 * 60_000;

/** Deduplication key: a single assistant per meeting within the company. */
export const dedupKey = (companyId: string, startAt: Date, url: string) =>
  `${companyId}:${startAt.toISOString()}:${url}`;

/** calendar.update and calendar.sync_events. Returns whether the calendar was ours. */
export async function handleCalendarWebhook(webhook: RecallWebhook, deps: CalendarDeps) {
  const recallCalendarId = webhook.data.calendar_id;
  if (!recallCalendarId) return "ignored" as const;
  const connection = await deps.db.calendarConnection.findUnique({ where: { recallCalendarId } });
  // From another environment with the same Recall.ai account: ignored.
  if (!connection) return "unknownCalendar" as const;

  if (webhook.event === "calendar.update") {
    const calendar = await deps.calendar.getCalendar(recallCalendarId);
    const status =
      calendar.status === "connected"
        ? "CONNECTED"
        : calendar.status === "connecting"
          ? "CONNECTING"
          : "DISCONNECTED";
    await deps.db.calendarConnection.update({
      where: { id: connection.id },
      data: { status, email: calendar.email ?? connection.email },
    });
    // Disconnected on the provider's side: Recall.ai has already cancelled the assistants.
    if (status === "DISCONNECTED") await releaseCalendar(deps, connection.id);
    return "handled" as const;
  }
  if (webhook.event === "calendar.sync_events") {
    await syncEvents(deps, connection);
    return "handled" as const;
  }
  return "ignored" as const;
}

/** Copies the events changed since last time and decides the assistant of each one. */
export async function syncEvents(deps: CalendarDeps, connection: CalendarConnection) {
  const startedAt = deps.now();
  const events = await deps.calendar.listEvents(
    connection.recallCalendarId,
    connection.syncedUntil?.toISOString(),
  );
  const platform = connection.platform;
  for (const event of events) {
    const raw = readRaw(platform, event.raw);
    const data = {
      title: raw.title ?? "—",
      startAt: new Date(event.startTime),
      endAt: new Date(event.endTime),
      meetingUrl: event.meetingUrl,
      organizerEmail: raw.organizer,
      attendeeEmails: raw.attendees,
      isDeleted: event.isDeleted,
    };
    const row = await deps.db.calendarEvent.upsert({
      where: { recallEventId: event.id },
      create: {
        companyId: connection.companyId,
        calendarId: connection.id,
        recallEventId: event.id,
        ...(await rememberedProject(deps.db, connection, event.id, data)),
        ...data,
      },
      update: data,
    });
    await reconcileEvent(deps, connection, row);
  }
  await deps.db.calendarConnection.update({
    where: { id: connection.id },
    data: {
      syncedUntil: startedAt,
      ...(connection.status !== "CONNECTED" && { status: "CONNECTED" }),
    },
  });
  return events.length;
}

/**
 * Calendar disconnected and connected again: the events return with other identifiers. The new
 * event keeps the project already chosen for the same person, time and link.
 */
async function rememberedProject(
  db: PrismaClient,
  connection: CalendarConnection,
  recallEventId: string,
  event: { startAt: Date; meetingUrl: string | null },
) {
  if (!event.meetingUrl) return {};
  if (await db.calendarEvent.findUnique({ where: { recallEventId }, select: { id: true } })) {
    return {}; // Already exists: the upsert only updates, without touching the project.
  }
  const before = await db.calendarEvent.findFirst({
    where: {
      companyId: connection.companyId,
      startAt: event.startAt,
      meetingUrl: event.meetingUrl,
      calendar: { memberId: connection.memberId },
    },
    orderBy: { createdAt: "desc" },
    select: { projectId: true, meetingId: true, fromMeetingId: true },
  });
  if (!before?.projectId) return {};
  return {
    projectId: before.projectId,
    fromMeetingId: before.meetingId ?? before.fromMeetingId,
  };
}

async function settingsOf(db: PrismaClient, companyId: string) {
  const [company, settings] = await Promise.all([
    db.company.findUniqueOrThrow({
      where: { id: companyId },
      select: { name: true, defaultLocale: true },
    }),
    db.companySettings.findUnique({ where: { companyId } }),
  ]);
  return effectiveSettings(company, settings);
}

/** Decides whether the event has an assistant and brings Recall.ai and the meeting in line. */
export async function reconcileEvent(
  deps: CalendarDeps,
  connection: CalendarConnection,
  event: CalendarEvent,
  options: { force?: boolean; actorUserId?: string } = {},
) {
  const link = event.meetingUrl ? parseMeetingUrl(event.meetingUrl) : null;
  const upcoming = event.endAt.getTime() > deps.now().getTime();
  const usable = !event.isDeleted && !!link && upcoming && connection.status !== "DISCONNECTED";
  if (!usable) {
    if (event.meetingId) await detachEvent(deps, event, { unschedule: !event.isDeleted });
    return "none" as const;
  }
  const invites = connection.memberId === null;
  const settings = await settingsOf(deps.db, connection.companyId);
  const wanted =
    !event.botCancelled && (invites || settings.autoJoin || !!event.meetingId || !!options.force);
  if (!wanted) return "none" as const;
  return scheduleEvent(deps, connection, event, link!, settings, options.actorUserId);
}

/**
 * The assistant already failed and its meeting was left behind (Failed and without events):
 * another one is needed. If it is still in a calendar, or if someone tried again and one is on its
 * way or recording, no: two in the same meeting would spoil the transcript.
 */
async function needsAnother(db: PrismaClient, recallBotId: string) {
  const bot = await db.meetingBot.findUnique({
    where: { recallBotId },
    include: {
      meeting: {
        include: { calendarEvents: { where: { isDeleted: false }, select: { id: true } } },
      },
    },
  });
  return (
    bot?.status === "FAILED" &&
    bot.meeting.status === "FAILED" &&
    bot.meeting.calendarEvents.length === 0
  );
}

/** Schedules (or reschedules) the assistant on the event and links it to the company's meeting. */
async function scheduleEvent(
  deps: CalendarDeps,
  connection: CalendarConnection,
  event: CalendarEvent,
  link: { platform: import("@/generated/prisma/client").MeetingPlatform; url: string },
  settings: ReturnType<typeof effectiveSettings>,
  /** Who pressed "Send assistant"; empty when it is the sync. */
  actorUserId?: string,
) {
  const key = dedupKey(connection.companyId, event.startAt, link.url);
  const current = event.meetingId
    ? await deps.db.meeting.findUnique({ where: { id: event.meetingId } })
    : null;
  if (current && current.status !== "SCHEDULED") return "started" as const;
  // Changed time or link: the old meeting is no longer this event's.
  const moved =
    !!current &&
    (current.startAt?.getTime() !== event.startAt.getTime() || current.meetingUrl !== link.url);
  // Already scheduled and identical: nothing to do (each sync does not ask Recall.ai again).
  if (current && !moved) return "scheduled" as const;

  const schedule = async (deduplicationKey: string) => {
    const { bots } = await deps.calendar.scheduleBot(event.recallEventId, {
      deduplicationKey,
      botName: settings.botName,
      joinMessage: settings.joinMessage,
      waitingRoomTimeoutSeconds: settings.waitingRoomMinutes * 60,
      joinAt: new Date(event.startAt.getTime() - JOIN_EARLY_MS).toISOString(),
      metadata: { companyId: connection.companyId },
    });
    return bots.find((b) => b.deduplicationKey === deduplicationKey)?.botId ?? bots[0]?.botId;
  };
  let botId = await schedule(key);
  // Same time and link as an assistant that already failed: Recall.ai may return that one (the
  // documentation does not say). Another is requested, with a key that is the same in every
  // calendar.
  if (botId && (await needsAnother(deps.db, botId))) botId = await schedule(`${key}:${botId}`);
  if (!botId) throw new Error(`Recall.ai: event ${event.recallEventId} got no assistant.`);

  // Who "sends" the assistant: the calendar's owner; on the assistant account, the admin who
  // connected it.
  const sentById = connection.memberId ?? connection.connectedById;
  const result = await deps.db.$transaction(async (tx) => {
    // One meeting per key, even with simultaneous syncs (the same event in two calendars, or the
    // webhook and the sync of someone who has just connected): locks the key and reads again.
    await tx.$executeRaw`select pg_advisory_xact_lock(hashtext(${key}))`;
    // Someone may be choosing the project right now (setMeetingProjectAction).
    if (moved) await lockMeeting(tx, current!.id);
    await tx.$queryRaw`select id from "CalendarEvent" where id = ${event.id} for update`;
    const fresh = await tx.calendarEvent.findUniqueOrThrow({
      where: { id: event.id },
      include: { meeting: true },
    });
    const sameMeeting = (m: { startAt: Date | null; meetingUrl: string } | null) =>
      !!m && m.startAt?.getTime() === event.startAt.getTime() && m.meetingUrl === link.url;
    const twin = await tx.calendarEvent.findFirst({
      where: {
        companyId: connection.companyId,
        startAt: event.startAt,
        meetingUrl: event.meetingUrl,
        isDeleted: false,
        meetingId: { not: null },
        id: { not: event.id },
      },
      select: { meetingId: true },
    });
    // An assistant that has started never moves to another meeting: if Recall.ai returns the same
    // one, the event goes back to its meeting.
    const known = await tx.meetingBot.findUnique({
      where: { recallBotId: botId },
      include: { meeting: true },
    });
    const startedBot = !!known && known.status !== "SCHEDULED";
    let meetingId =
      (sameMeeting(fresh.meeting) ? fresh.meetingId : null) ??
      twin?.meetingId ??
      (startedBot && sameMeeting(known.meeting) ? known.meetingId : null);
    // New meeting: the old one's project or, without one, what stayed on the event.
    let projectId = fresh.meeting ? fresh.meeting.projectId : fresh.projectId;
    if (!meetingId) {
      // Only what stayed on the event: someone else may have chosen it.
      const sender = { companyId: connection.companyId, memberId: sentById };
      if (!fresh.meeting && projectId && !(await senderCanChoose(tx, sender, projectId))) {
        projectId = null;
      }
      meetingId = (
        await tx.meeting.create({
          data: {
            companyId: connection.companyId,
            projectId,
            title: event.title,
            platform: link.platform,
            meetingUrl: link.url,
            source: connection.memberId ? "CALENDAR" : "INVITE",
            status: "SCHEDULED",
            sentById,
            startAt: event.startAt,
            endAt: event.endAt,
          },
        })
      ).id;
      if (projectId) {
        // Who chose the project is in the log of the meeting it came from.
        await tx.auditLog.create({
          data: {
            companyId: connection.companyId,
            actorUserId,
            entityType: "Meeting",
            entityId: meetingId,
            action: "meeting.projectInherited",
            after: {
              projectId,
              eventId: event.id,
              fromMeetingId: fresh.meeting ? fresh.meeting.id : fresh.fromMeetingId,
            },
          },
        });
      }
    } else {
      ({ projectId } = await tx.meeting.update({
        where: { id: meetingId },
        data: { endAt: event.endAt },
      }));
    }
    await tx.meetingBot.upsert({
      where: { recallBotId: botId },
      create: { companyId: connection.companyId, meetingId, recallBotId: botId, sentById },
      update: startedBot ? {} : { meetingId },
    });
    await tx.calendarEvent.update({ where: { id: event.id }, data: { meetingId, projectId } });
    // In the same transaction: nobody gets to choose the project of a meeting about to go.
    const kept = moved && (await dropIfOrphan(tx, current!.id));
    return { kept, started: startedBot && known.meetingId === meetingId };
  });
  if (result.kept) await withdrawRetriesSafely(deps, current!.id);
  return result.started ? ("started" as const) : ("scheduled" as const);
}

/** What stays on a loose event: the meeting's project and which meeting it was. */
const projectFrom = (meeting: { id: string; projectId: string | null }) => ({
  projectId: meeting.projectId,
  fromMeetingId: meeting.projectId && meeting.id,
});

/**
 * Takes the event out of the meeting (and the assistant, if needed); a meeting without events
 * goes.
 */
async function detachEvent(
  deps: CalendarDeps,
  event: CalendarEvent,
  options: { unschedule: boolean },
) {
  if (options.unschedule) {
    await deps.calendar.unscheduleBot(event.recallEventId).catch((error) => {
      console.error(
        `Recall.ai: could not remove the assistant from event ${event.recallEventId}.`,
        error,
      );
    });
  }
  if (await unlinkEvent(deps, event.id, event.meetingId!)) {
    await withdrawRetriesSafely(deps, event.meetingId!);
  }
}

/**
 * Releases the event from the meeting, which goes if it has no others. Its project stays on the
 * event, for when it returns. Returns the same as dropIfOrphan.
 */
async function unlinkEvent(
  deps: CalendarDeps,
  eventId: string,
  meetingId: string,
  data: { botCancelled?: boolean } = {},
) {
  return deps.db.$transaction(async (tx) => {
    await lockMeeting(tx, meetingId);
    const { meeting } = await tx.calendarEvent.findUniqueOrThrow({
      where: { id: eventId },
      select: { meeting: { select: { id: true, projectId: true } } },
    });
    await tx.calendarEvent.update({
      where: { id: eventId },
      data: { ...data, meetingId: null, ...(meeting && projectFrom(meeting)) },
    });
    return dropIfOrphan(tx, meetingId);
  });
}

/**
 * A scheduled meeting that no longer comes from any event never happened: it goes (with the
 * assistant). Those that started always stay, and so do those where an assistant already failed,
 * even if "Try again" scheduled them once more. Returns true in that case: the meeting stays, but
 * the repeated assistant is no longer needed (withdrawRetries).
 */
async function dropIfOrphan(tx: Tx, meetingId: string): Promise<boolean> {
  // Two simultaneous syncs may get here with the same meeting: locks it, reads again and deletes
  // only if still needed (repeating is not an error).
  await lockMeeting(tx, meetingId);
  const meeting = await tx.meeting.findUnique({
    where: { id: meetingId },
    include: {
      calendarEvents: { where: { isDeleted: false }, select: { id: true } },
      bots: { select: { status: true } },
    },
  });
  if (!meeting || meeting.status !== "SCHEDULED" || meeting.source === "LINK") return false;
  if (meeting.calendarEvents.length > 0) return false;
  await tx.calendarEvent.updateMany({
    where: { meetingId },
    data: { meetingId: null, ...projectFrom(meeting) },
  });
  if (meeting.bots.some((bot) => bot.status !== "SCHEDULED")) return true;
  await tx.meetingBot.deleteMany({ where: { meetingId } });
  await tx.meeting.deleteMany({ where: { id: meetingId } });
  return false;
}

/** Removes the assistants still on their way to a meeting that lost its event. */
async function withdrawRetries(deps: CalendarDeps, meetingId: string) {
  const bots = await deps.db.meetingBot.findMany({
    where: { meetingId, status: { in: ["SCHEDULED", "WAITING_ROOM"] } },
    orderBy: { createdAt: "asc" },
  });
  if (bots.length === 0) return;
  // Imported only here: the daily job (scripts/purge-companies.ts) reaches this file through the
  // demo and must not load the meeting life cycle, which brings in next-intl.
  const { withdrawBot } = await import("@/server/meetings/withdraw");
  for (const bot of bots) {
    await withdrawBot(bot.recallBotId, { db: deps.db, recall: deps.calendar, now: deps.now });
  }
}

/** During a sync, a Recall.ai error here must not stop the other events. */
async function withdrawRetriesSafely(deps: CalendarDeps, meetingId: string) {
  await withdrawRetries(deps, meetingId).catch((error) =>
    console.error(
      `Recall.ai: could not remove the duplicate assistant of meeting ${meetingId}.`,
      error,
    ),
  );
}

/** Calendar disconnected: the meetings scheduled from it go. */
export async function releaseCalendar(deps: CalendarDeps, connectionId: string) {
  const events = await deps.db.calendarEvent.findMany({
    where: { calendarId: connectionId, meetingId: { not: null } },
  });
  for (const event of events) {
    if (await unlinkEvent(deps, event.id, event.meetingId!)) {
      await withdrawRetriesSafely(deps, event.meetingId!);
    }
  }
}

/**
 * "Cancel assistant": takes it off every event of the meeting; it does not come back by itself.
 */
export async function cancelMeetingBot(deps: CalendarDeps, meetingId: string) {
  const events = await deps.db.calendarEvent.findMany({ where: { meetingId } });
  const ended = await deps.db.meetingBot.count({ where: { meetingId, status: "FAILED" } });
  for (const event of events) {
    await deps.calendar.unscheduleBot(event.recallEventId).catch((error) => {
      // This event's assistant had already failed: there may be nothing left to remove.
      if (!ended) throw error;
      console.error(`Recall.ai: event ${event.recallEventId} no longer had an assistant.`, error);
    });
    await unlinkEvent(deps, event.id, meetingId, { botCancelled: true });
  }
  await deps.db.$transaction((tx) => dropIfOrphan(tx, meetingId));
  // Also if it has entered the waiting room meanwhile. Here an error propagates: whoever cancelled
  // must know that the assistant may still join.
  if (ended) await withdrawRetries(deps, meetingId);
}

/** "Send assistant" on an event without one (join automatically turned off). */
export async function sendBotToEvent(deps: CalendarDeps, eventId: string, actorUserId?: string) {
  const event = await deps.db.calendarEvent.update({
    where: { id: eventId },
    data: { botCancelled: false },
    include: { calendar: true },
  });
  const { calendar, ...row } = event;
  return reconcileEvent(deps, calendar, row, { force: true, actorUserId });
}

/** Reviews a company's future events (e.g. "Join automatically" just turned on). */
export async function reconcileCompany(deps: CalendarDeps, companyId: string) {
  const events = await deps.db.calendarEvent.findMany({
    where: {
      companyId,
      isDeleted: false,
      endAt: { gt: deps.now() },
      calendar: { status: "CONNECTED" },
    },
    include: { calendar: true },
    orderBy: { startAt: "asc" },
  });
  for (const { calendar, ...event } of events) {
    try {
      await reconcileEvent(deps, calendar, event);
    } catch (error) {
      console.error(`Calendar: could not review event ${event.recallEventId}.`, error);
    }
  }
}
