import "server-only";
import type { CalendarPlatform } from "@/generated/prisma/client";
import type { CalendarDeps } from "./sync";
import { RECALL_PLATFORM } from "./events";
import { releaseCalendar, syncEvents } from "./sync";

// Connect and disconnect calendars in Recall.ai (both the real OAuth and the simulated one end up
// here). Each person has one connected calendar; the company, one assistant account (invitations).

export async function connectCalendar(
  deps: CalendarDeps,
  input: {
    companyId: string;
    /** null: conta do assistente (convites). */
    memberId: string | null;
    connectedById: string;
    platform: CalendarPlatform;
    refreshToken: string;
    clientId: string;
    clientSecret: string;
    /** Expected email (in the simulated one it is what gets stored). */
    email: string;
  },
) {
  // One of each: the previous one is disconnected first.
  const previous = await deps.db.calendarConnection.findMany({
    where: {
      companyId: input.companyId,
      memberId: input.memberId,
      status: { not: "DISCONNECTED" },
    },
  });
  for (const connection of previous) await disconnectCalendar(deps, connection.id);

  const calendar = await deps.calendar.createCalendar({
    platform: RECALL_PLATFORM[input.platform],
    refreshToken: input.refreshToken,
    clientId: input.clientId,
    clientSecret: input.clientSecret,
    metadata: {
      company_id: input.companyId,
      kind: input.memberId ? "personal" : "invites",
      email: input.email,
    },
  });
  const connection = await deps.db.calendarConnection.create({
    data: {
      companyId: input.companyId,
      memberId: input.memberId,
      connectedById: input.connectedById,
      platform: input.platform,
      recallCalendarId: calendar.id,
      email: calendar.email ?? input.email,
      status: calendar.status === "connected" ? "CONNECTED" : "CONNECTING",
    },
  });
  // The events also arrive by webhook, but may come before the calendar is stored: sync once now
  // (repeating does no harm).
  await syncEvents(deps, connection).catch((error) =>
    console.error(`Calendar: first sync of ${calendar.id} failed.`, error),
  );
  return connection;
}

/** Disconnects in Recall.ai (which cancels the assistants) and removes the scheduled meetings. */
export async function disconnectCalendar(deps: CalendarDeps, connectionId: string) {
  const connection = await deps.db.calendarConnection.findUniqueOrThrow({
    where: { id: connectionId },
  });
  try {
    await deps.calendar.deleteCalendar(connection.recallCalendarId);
  } catch (error) {
    // It no longer exists on the Recall.ai side: it is disconnected all the same.
    console.error(
      `Recall.ai: could not disconnect calendar ${connection.recallCalendarId}.`,
      error,
    );
  }
  await deps.db.calendarConnection.update({
    where: { id: connectionId },
    data: { status: "DISCONNECTED" },
  });
  await releaseCalendar(deps, connectionId);
}
