import type { CalendarPlatform } from "@/generated/prisma/client";
import type { RecallCalendarPlatform } from "@/server/integrations/recall/types";

// What the app reads from each provider's "raw" (the event as Google or Microsoft give it): title,
// organiser and guests. Fields from the Google Calendar API (summary, organizer.email,
// attendees[].email) and from Microsoft Graph (subject, organizer.emailAddress.address,
// attendees[].emailAddress.address).

export const RECALL_PLATFORM: Record<CalendarPlatform, RecallCalendarPlatform> = {
  GOOGLE: "google_calendar",
  MICROSOFT: "microsoft_outlook",
};

type Raw = Record<string, unknown> | null | undefined;

const str = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);
const email = (value: unknown) => str(value)?.toLowerCase() ?? null;

export function readRaw(platform: CalendarPlatform, raw: unknown) {
  const r = (raw ?? {}) as Raw & Record<string, unknown>;
  if (platform === "MICROSOFT") {
    const organizer = (r.organizer as { emailAddress?: { address?: unknown } } | undefined)
      ?.emailAddress?.address;
    const attendees = Array.isArray(r.attendees)
      ? (r.attendees as { emailAddress?: { address?: unknown } }[]).map((a) =>
          email(a.emailAddress?.address),
        )
      : [];
    return {
      title: str(r.subject),
      organizer: email(organizer),
      attendees: attendees.filter((a): a is string => !!a),
    };
  }
  const attendees = Array.isArray(r.attendees)
    ? (r.attendees as { email?: unknown }[]).map((a) => email(a.email))
    : [];
  return {
    title: str(r.summary),
    organizer: email((r.organizer as { email?: unknown } | undefined)?.email),
    attendees: attendees.filter((a): a is string => !!a),
  };
}
