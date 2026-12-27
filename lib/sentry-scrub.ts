import type { Breadcrumb, ErrorEvent } from "@sentry/nextjs";

// Filter before sending to Sentry: no personal data or secret leaves. Sentry's own collection is
// off in sentry.ts (dataCollection); this catches what comes inside the error texts: the password
// recovery token, in the path of the email link (/api/auth/reset-password/<token>) and in the
// ?token= of the reset screen; everything after the "?" in URLs (the token, and the code and state
// of the calendar return); and emails, replaced with [email]. Console messages (console.error…) are
// not sent: they carry raw errors, with meeting links, names and emails. Clicks and typing in the
// browser (ui.*) are not sent either: they carry button text, which contains people's names,
// meeting titles and task texts.

const RESET_PATH = /(\/reset-password\/)[^/?#\s]+/g;
// Only URL parameters (?a=b…): a "?" at the end of a sentence stays.
const QUERY = /\?(?=[^\s#]*=)[^\s#]*/g;
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;

export function scrubText(value: string): string {
  return value.replace(RESET_PATH, "$1[token]").replace(QUERY, "").replace(EMAIL, "[email]");
}

const scrub = <T>(value: T): T => (typeof value === "string" ? (scrubText(value) as T) : value);

export function scrubBreadcrumb(crumb: Breadcrumb): Breadcrumb | null {
  if (crumb.category === "console" || crumb.category?.startsWith("ui.")) return null;
  const next: Breadcrumb = { ...crumb };
  if (next.message !== undefined) next.message = scrub(next.message);
  if (next.data) {
    const data: Record<string, unknown> = { ...next.data };
    for (const key of ["url", "from", "to"]) {
      if (key in data) data[key] = scrub(data[key]);
    }
    next.data = data;
  }
  return next;
}

export function scrubEvent(event: ErrorEvent): ErrorEvent {
  // Who the person is never goes (dataCollection no longer adds it; this is the second barrier).
  const next: ErrorEvent = { ...event };
  delete next.user;
  if (next.message !== undefined) next.message = scrub(next.message);
  if (next.transaction !== undefined) next.transaction = scrub(next.transaction);
  if (next.request) {
    // Only the method and the clean URL stay: no parameters, cookies, headers or body.
    const request = { ...next.request };
    delete request.query_string;
    delete request.cookies;
    delete request.headers;
    delete request.data;
    delete request.env;
    next.request = { ...request, ...(request.url !== undefined && { url: scrub(request.url) }) };
  }
  if (next.breadcrumbs) {
    next.breadcrumbs = next.breadcrumbs
      .map(scrubBreadcrumb)
      .filter((crumb): crumb is Breadcrumb => crumb !== null);
  }
  // captureRequestError stores the request path here, with the token if it is the email link.
  const nextjs = next.contexts?.nextjs as Record<string, unknown> | undefined;
  if (nextjs && "request_path" in nextjs) {
    next.contexts = {
      ...next.contexts,
      nextjs: { ...nextjs, request_path: scrub(nextjs.request_path) },
    };
  }
  if (next.exception?.values) {
    next.exception = {
      ...next.exception,
      values: next.exception.values.map((value) => ({ ...value, value: scrub(value.value) })),
    };
  }
  return next;
}
