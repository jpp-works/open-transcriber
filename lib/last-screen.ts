// Origin screen of a meeting: the meeting's "back" link and the underlined tab follow the last app
// screen visited, with its week, filters and search. Without an origin screen (email link, new tab,
// reloaded page), the Calendar.

import { routing } from "@/i18n/routing";

export const ORIGIN_SCREENS = ["/calendar", "/history", "/tasks", "/management"] as const;
export type OriginScreen = (typeof ORIGIN_SCREENS)[number];
export type LastScreen = { pathname: OriginScreen; query: Record<string, string> };

export const DEFAULT_SCREEN: LastScreen = { pathname: "/calendar", query: {} };

/**
 * The screen to remember for this URL (internal path, without language), or null if it does not
 * count.
 */
export function originScreen(pathname: string, search: string): LastScreen | null {
  const screen = ORIGIN_SCREENS.find((s) => s === pathname);
  if (!screen) return null;
  return { pathname: screen, query: Object.fromEntries(new URLSearchParams(search)) };
}

/**
 * What stays remembered after opening this URL: an origin screen replaces the previous one; a
 * meeting (also when switching language in it) keeps it; anything else (sign-in, sign-out,
 * developer) forgets it, so another person on the same browser does not inherit the search.
 */
export function nextLastScreen(
  previous: LastScreen | null,
  pathname: string,
  search: string,
): LastScreen | null {
  const screen = originScreen(pathname, search);
  if (screen) return screen;
  if (pathname.startsWith("/meetings/")) return previous;
  return null;
}

/** The same, from the browser's URL (with language and translated path, e.g. /en/history). */
export function originScreenFromUrl(pathname: string, search: string): LastScreen | null {
  const [, locale, ...rest] = pathname.split("/");
  const path = `/${rest.join("/")}`.replace(/\/$/, "") || "/";
  const screen = ORIGIN_SCREENS.find(
    (s) => routing.pathnames[s][locale as keyof (typeof routing.pathnames)[typeof s]] === path,
  );
  return screen ? originScreen(screen, search) : null;
}

/** The same screen with the same filters (to avoid needless redraws). */
export function sameScreen(a: LastScreen | null, b: LastScreen | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.pathname !== b.pathname) return false;
  return new URLSearchParams(a.query).toString() === new URLSearchParams(b.query).toString();
}
