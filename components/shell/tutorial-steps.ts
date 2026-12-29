// Guided tour steps per profile. Each step gives the screen and the element to highlight (data-tour
// attribute); the texts are in Tutorial.steps.

import type pt from "@/messages/pt.json";
import type { AppPathname } from "@/i18n/routing";

export type TourRole = "USER" | "PM" | "ADMIN";

/** The steps with text in Tutorial.steps (the name is also the data-tour). */
export type TourKey = keyof (typeof pt)["Tutorial"]["steps"];

export const MEETING_PATH = "/meetings/[id]";
export type TourPath = AppPathname | typeof MEETING_PATH;

export type TourStep = {
  key: TourKey;
  path: TourPath;
  selector: string;
  /**
   * What to highlight when the element does not exist on this screen, instead of skipping the
   * step.
   */
  fallback?: string;
  side?: "top" | "bottom" | "left" | "right";
};

const tour = (key: TourKey, path: TourPath, side?: TourStep["side"]): TourStep => ({
  key,
  path,
  selector: `[data-tour="${key}"]`,
  side,
});

const MEETING_KEYS = [
  ["meeting-summary", "bottom"],
  ["meeting-decisions", "top"],
  ["meeting-personal", "bottom"],
  ["meeting-share", "bottom"],
] as const;

/**
 * The meeting steps: on the most recent ready meeting this person can see; without one, History is
 * highlighted (where meetings will appear), without skipping steps. Anyone who only received the
 * meeting as shared has no "Share" or "Export": the tabs are highlighted instead.
 */
function meetingSteps(hasMeeting: boolean): TourStep[] {
  return MEETING_KEYS.map(([key, side]) =>
    hasMeeting
      ? {
          ...tour(key, MEETING_PATH, side),
          fallback: key === "meeting-share" ? '[data-tour="meeting-summary"]' : undefined,
        }
      : { key, path: "/history", selector: '[data-tour="nav-history"]', side: "bottom" },
  );
}

/**
 * Admin: 12 steps (Calendar, meeting, History, Tasks, bell, Admin and profile). User and PM: the
 * same without Admin. The demo has no profile menu ("Sign in" in place of the avatar): the last
 * step is "View as" in the banner.
 */
export function tourSteps(
  role: TourRole,
  { demo, hasMeeting }: { demo: boolean; hasMeeting: boolean },
): TourStep[] {
  const last: TourPath = role === "ADMIN" ? "/management" : "/tasks";
  return [
    tour("agenda-send", "/calendar", "bottom"),
    // On a phone the panel only exists while there are assistants.
    { ...tour("agenda-active", "/calendar", "left"), fallback: '[data-tour="agenda-send"]' },
    tour("agenda-grid", "/calendar", "top"),
    ...meetingSteps(hasMeeting),
    tour("history-search", "/history", "bottom"),
    tour("tasks-board", "/tasks", "top"),
    tour("bell", "/tasks", "bottom"),
    ...(role === "ADMIN" ? [tour("management", "/management", "bottom")] : []),
    demo ? tour("view-as", last, "bottom") : tour("profile", last, "bottom"),
  ];
}
