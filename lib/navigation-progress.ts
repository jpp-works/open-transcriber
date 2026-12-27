// State of the navigation bar. Next says when a navigation starts (onRouterTransitionStart, in
// instrumentation-client.ts); it ends when the URL changes (NavigationProgress). Browser only.

type Listener = () => void;

const SAFETY_TIMEOUT_MS = 15_000;
const listeners = new Set<Listener>();
let pending: string | null = null;
let safety: ReturnType<typeof setTimeout> | undefined;

const emit = () => listeners.forEach((listener) => listener());
const sameDocument = (url: URL) =>
  url.pathname === window.location.pathname && url.search === window.location.search;

export function navigationStarted(href: string) {
  const url = new URL(href, window.location.href);
  // To the same URL (or just the anchor) the URL does not change: there is no end to wait for.
  if (url.origin !== window.location.origin || sameDocument(url)) return;
  pending = url.pathname + url.search;
  clearTimeout(safety);
  // If the navigation never arrives (error, cancelled), the bar does not get stuck.
  safety = setTimeout(navigationDone, SAFETY_TIMEOUT_MS);
  emit();
}

export function navigationDone() {
  if (pending === null) return;
  pending = null;
  clearTimeout(safety);
  emit();
}

export function subscribeNavigation(listener: Listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const pendingNavigation = () => pending;
