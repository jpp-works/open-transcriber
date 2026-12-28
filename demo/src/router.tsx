import {
  createContext,
  Fragment,
  startTransition,
  use,
  useContext,
  useLayoutEffect,
  useState,
  type ReactNode,
} from "react";
import { routing, type AppLocale } from "@/i18n/routing";
import { showToast } from "@/components/shell/toaster";
import { navigationDone, navigationStarted } from "@/lib/navigation-progress";
import {
  BASE,
  hrefFor,
  matchPath,
  otherLocalePath,
  withoutBase,
  type Href,
  type Route,
} from "./paths";
import { resolveTree } from "./resolve";
import { NotFound } from "./not-found";
import { PAGES, Shell } from "./pages";
import { writesDone } from "./server/pending";
import { signedInId } from "./server/session";
import { TEXTS } from "./texts";

// The demo router: what Next did on the server (choosing the screen for the address, reading the
// data, following redirects) done in the page. Navigation runs in React transitions, as in Next:
// the old screen stays until the new one is ready, and the "saving" buttons wait for the updated
// screen.

export class RedirectSignal extends Error {
  constructor(readonly to: string) {
    super(`redirect ${to}`);
  }
}
export class NotFoundSignal extends Error {}

type HistoryMode = "push" | "replace" | "none";
export type View = {
  href: string;
  pathname: string;
  search: string;
  locale: AppLocale;
  route: Route;
  params: Record<string, string>;
  title: string;
  tree: ReactNode;
  history: HistoryMode;
  scroll: boolean;
};

export const START = "/calendar";
/**
 * The app frame around a screen. The key is the person: "Ver como" opens everything afresh, and
 * what one person left unsent (open panels, filters) does not pass on to the other.
 */
const framed = (children: ReactNode) => <Shell key={signedInId()}>{children}</Shell>;

/** Addresses with no screen in the demo (sign-in, old logins): they open the start. */
const isScreen = (route: Route): route is keyof typeof PAGES => route in PAGES;

export const browserLocale = (): AppLocale => {
  for (const language of navigator.languages) {
    const found = routing.locales.find((locale) => language.toLowerCase().startsWith(locale));
    if (found) return found;
  }
  return routing.defaultLocale;
};

let locale: AppLocale = routing.defaultLocale;
export const currentLocale = () => locale;

async function load(href: string, history: HistoryMode, scroll: boolean): Promise<View> {
  await writesDone();
  let target = href;
  for (let hops = 0; hops < 5; hops++) {
    const url = new URL(target, window.location.origin);
    const pathname = withoutBase(url.pathname);
    const first = pathname.split("/")[1] as AppLocale;
    if (!routing.locales.includes(first)) {
      target = `${BASE}/${browserLocale()}${pathname === "/" ? "" : pathname}${url.search}`;
      continue;
    }
    locale = first;
    const match = matchPath(pathname);
    const view = {
      href: target,
      pathname,
      search: url.search,
      locale: first,
      route: match?.route ?? START,
      params: match?.params ?? {},
      title: "transcriber",
      tree: null,
      // A redirect does not leave the address it came from in the history.
      history: hops > 0 && history === "none" ? ("replace" as const) : history,
      scroll,
    };
    const missing = async () => ({
      ...view,
      tree: await resolveTree(framed(<NotFound locale={first} />)),
    });
    if (!match) {
      const translated = otherLocalePath(pathname, first);
      if (!translated) return missing();
      target = translated + url.search;
      continue;
    }
    if (!isScreen(match.route)) {
      target = hrefFor(START, first);
      continue;
    }
    const page = PAGES[match.route];
    const props = {
      params: Promise.resolve({ locale: first, ...match.params }),
      searchParams: Promise.resolve(Object.fromEntries(url.searchParams)),
    };
    try {
      const [tree, metadata] = await Promise.all([
        resolveTree(framed(<Fragment key={pathname}>{page.default(props as never)}</Fragment>)),
        page.generateMetadata(props as never),
      ]);
      return { ...view, tree, title: String(metadata.title ?? "transcriber") };
    } catch (signal) {
      if (signal instanceof NotFoundSignal) return missing();
      if (!(signal instanceof RedirectSignal)) throw signal;
      target = signal.to;
    }
  }
  throw new Error(`Too many redirects: ${href} → ${target}`);
}

/** What is on the screen: it stays there if the next one fails. */
let onScreen: View | null = null;
let show: ((next: Promise<View>) => void) | null = null;
/** The last requested address, even if it is not on the screen yet. */
let wanted: { href: string; history: HistoryMode } = { href: "/", history: "replace" };

function request(href: string, history: HistoryMode, scroll: boolean) {
  wanted = { href, history };
  const next = load(href, history, scroll).catch((error) => {
    if (!onScreen) throw error;
    console.error(error);
    const { title, description } = TEXTS[onScreen.locale].loadFailed;
    showToast("error", title, description);
    navigationDone();
    locale = onScreen.locale;
    return { ...onScreen, history: "none" as const, scroll: false };
  });
  startTransition(() => show?.(next));
  return next;
}

type Options = { scroll?: boolean; locale?: AppLocale };

export const router = {
  go(href: string, { replace = false, scroll = true }: { replace?: boolean; scroll?: boolean }) {
    navigationStarted(href);
    void request(href, replace ? "replace" : "push", scroll);
  },
  push(href: Href, { scroll, locale: other }: Options = {}) {
    router.go(hrefFor(href, other ?? locale), { scroll });
  },
  replace(href: Href, { scroll, locale: other }: Options = {}) {
    router.go(hrefFor(href, other ?? locale), { replace: true, scroll });
  },
  /** Reads the screen data again, without losing what is open. */
  refresh() {
    void request(wanted.href, wanted.history, false);
  },
  back: () => window.history.back(),
  forward: () => window.history.forward(),
  prefetch: () => {},
};

export function firstView() {
  const { pathname, search } = window.location;
  wanted = { href: pathname + search, history: "replace" };
  return load(wanted.href, "replace", false);
}

const RouteContext = createContext<View | null>(null);
export const useRoute = () => useContext(RouteContext)!;

export function Router({
  first,
  children,
}: {
  first: Promise<View>;
  children: (view: View) => ReactNode;
}) {
  const [current, setCurrent] = useState(first);
  const view = use(current);

  useLayoutEffect(() => {
    show = setCurrent;
    const onPop = () => {
      const { pathname, search } = window.location;
      void request(pathname + search, "none", false);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // The address changes when the new screen appears, as in Next.
  useLayoutEffect(() => {
    onScreen = view;
    const shown = window.location.pathname + window.location.search;
    if (view.href !== shown) {
      if (view.history === "push") window.history.pushState(null, "", view.href);
      else window.history.replaceState(null, "", view.href);
    }
    wanted = { href: view.href, history: "none" };
    document.title = view.title;
    if (view.scroll) window.scrollTo(0, 0);
  }, [view]);

  return <RouteContext value={view}>{children(view)}</RouteContext>;
}
