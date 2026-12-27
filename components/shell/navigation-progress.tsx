"use client";

import { useEffect, useSyncExternalStore } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { navigationDone, pendingNavigation, subscribeNavigation } from "@/lib/navigation-progress";

// 2 px primary bar at the top of the screen, only if a page change takes over 300 ms: it is mounted
// during navigation, but the animation only shows it at 300 ms (globals.css). Advances to 90 % and
// disappears when the new page arrives.
export function NavigationProgress() {
  const pending = useSyncExternalStore(subscribeNavigation, pendingNavigation, () => null);
  const pathname = usePathname();
  const search = useSearchParams().toString();

  useEffect(() => {
    navigationDone();
  }, [pathname, search]);

  if (pending === null) return null;
  return (
    <div
      aria-hidden
      data-slot="navigation-progress"
      className="pointer-events-none fixed inset-x-0 top-0 z-[60] h-0.5 origin-left animate-nav-progress bg-primary"
    />
  );
}
