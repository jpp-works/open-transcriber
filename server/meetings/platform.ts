import type { MeetingPlatform } from "@/generated/prisma/client";

// Accepted meeting links: Teams, Google Meet and Zoom, with or without a subdomain
// (us02web.zoom.us). Returns the platform and the clean link, or null if it is none of these.

const LINK =
  /^https?:\/\/([a-z0-9-]+\.)*(teams\.microsoft\.com|teams\.live\.com|meet\.google\.com|zoom\.us)(\/|$)/i;

export const PLATFORM_LABEL: Record<MeetingPlatform, string> = {
  TEAMS: "Teams",
  GOOGLE_MEET: "Google Meet",
  ZOOM: "Zoom",
};

export function parseMeetingUrl(value: string): { platform: MeetingPlatform; url: string } | null {
  const url = value.trim();
  const match = LINK.exec(url);
  if (!match) return null;
  try {
    new URL(url);
  } catch {
    return null;
  }
  const host = match[2]!.toLowerCase();
  const platform: MeetingPlatform = host.startsWith("teams")
    ? "TEAMS"
    : host.startsWith("meet")
      ? "GOOGLE_MEET"
      : "ZOOM";
  return { platform, url };
}
