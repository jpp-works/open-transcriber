"use client";

import { useSyncExternalStore } from "react";

// Same limit as Tailwind's `md`: below it, the phone layout.
const QUERY = "(width < 48rem)";

function subscribe(onChange: () => void) {
  const media = window.matchMedia(QUERY);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

/**
 * Whether the screen is as narrow as a phone; null while the page still comes from the server. Only
 * for content that should not exist on the page at other widths: for looks, use `max-md:`.
 */
export function usePhone(): boolean | null {
  return useSyncExternalStore<boolean | null>(
    subscribe,
    () => window.matchMedia(QUERY).matches,
    () => null,
  );
}
