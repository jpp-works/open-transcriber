import { routing, type AppLocale } from "@/i18n/routing";

// Translated addresses: internal route ("/calendar") ↔ address ("/en/calendar"), from i18n/routing.ts,
// the same table as the app.

/** The folder the site is served from ("/open-transcriber"; "" at the root of a domain). */
export const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");
export const withoutBase = (pathname: string) =>
  pathname === BASE || pathname.startsWith(`${BASE}/`)
    ? pathname.slice(BASE.length) || "/"
    : pathname;

export type Route = keyof typeof routing.pathnames;
type Values = Record<string, string | number | boolean | null | undefined>;
export type Href = string | { pathname: string; params?: Values; query?: Values };

const template = (route: Route, locale: AppLocale) => {
  const path = routing.pathnames[route];
  return typeof path === "string" ? path : path[locale];
};

/** The full address, with the folder: it goes in links and in the address bar. */
export function hrefFor(href: Href, locale: AppLocale): string {
  const {
    pathname,
    params = {},
    query = {},
  } = typeof href === "string" ? { pathname: href } : href;
  const [route = "", ownQuery = ""] = pathname.split("?");
  const path = (route in routing.pathnames ? template(route as Route, locale) : route).replace(
    /\[(\w+)\]/g,
    (_, name: string) => encodeURIComponent(String(params[name])),
  );
  const search = new URLSearchParams(ownQuery);
  for (const [key, value] of Object.entries(query)) if (value != null) search.set(key, `${value}`);
  const text = search.toString();
  return `${BASE}/${locale}${path === "/" ? "" : path}${text && `?${text}`}`;
}

/** null if malformed ("%E0"). */
const decoded = (part: string) => {
  try {
    return decodeURIComponent(part);
  } catch {
    return null;
  }
};

export type Match = { locale: AppLocale; route: Route; params: Record<string, string> };

/**
 * The same screen with the other language's address ("/pt/calendar"): the right address, as in the
 * app.
 */
export function otherLocalePath(pathname: string, locale: AppLocale): string | null {
  const rest = pathname.split("/").slice(2).join("/");
  for (const other of routing.locales) {
    const match = other === locale ? null : matchPath(`/${other}/${rest}`);
    if (match) return hrefFor({ pathname: match.route, params: match.params }, locale);
  }
  return null;
}

/** The route of an address; null if it does not exist. */
export function matchPath(pathname: string): Match | null {
  const clean = pathname.replace(/(.)\/+$/, "$1");
  for (const locale of routing.locales) {
    for (const route of Object.keys(routing.pathnames) as Route[]) {
      const names: string[] = [];
      const source = `/${locale}${template(route, locale)}`
        .replace(/\/$/, "")
        .replace(/\[(\w+)\]/g, (_, name: string) => {
          names.push(name);
          return "([^/]+)";
        });
      const found = clean.match(new RegExp(`^${source}$`));
      if (found) {
        const params: Record<string, string> = {};
        for (const [i, name] of names.entries()) {
          const value = decoded(found[i + 1]!);
          if (value === null) return null;
          params[name] = value;
        }
        return { locale, route, params };
      }
    }
  }
  return null;
}
