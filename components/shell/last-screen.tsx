"use client";

import { useEffect, useSyncExternalStore } from "react";
import { useSearchParams } from "next/navigation";
import { usePathname } from "@/i18n/navigation";
import {
  DEFAULT_SCREEN,
  type LastScreen,
  nextLastScreen,
  originScreenFromUrl,
  sameScreen,
} from "@/lib/last-screen";

// Kept in memory only (lost on reload → Calendar). Survives a language switch (navigation without
// reload); forgotten when leaving the app (e.g. sign-out), so another person on the same browser
// does not inherit the search.
let last: LastScreen | null = null;
const listeners = new Set<() => void>();

function setLast(screen: LastScreen | null) {
  if (sameScreen(last, screen)) return;
  last = screen;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// A click right after the page opens can arrive before the tracker below is active (page still
// hydrating) and the origin was lost. So the screen is also remembered at the moment of each click,
// from the browser's URL.
if (typeof window !== "undefined") {
  window.addEventListener(
    "click",
    () => {
      const screen = originScreenFromUrl(window.location.pathname, window.location.search);
      if (screen) setLast(screen);
    },
    true,
  );
}

/** Records the current screen (on every page, sign-in ones included); draws nothing. */
export function LastScreenTracker() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  useEffect(() => {
    setLast(nextLastScreen(last, pathname, search));
  }, [pathname, search]);
  return null;
}

/** The screen the meeting was opened from; the Calendar if there is none. */
export function useLastScreen(): LastScreen {
  return useSyncExternalStore(
    subscribe,
    () => last ?? DEFAULT_SCREEN,
    () => DEFAULT_SCREEN,
  );
}
