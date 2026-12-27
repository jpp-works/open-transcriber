// Content-Security-Policy reports (report-only). The browser sends the page, the blocked URL and
// sometimes part of the code: only the directive and the domain are kept here, without the page or
// who was on it.

const MAX_REPORTS = 10;

type Raw = Record<string, unknown>;

/** Only the domain of what was blocked, or the browser's keyword ("inline", "eval"…). */
export function blockedOrigin(blocked: unknown): string {
  if (typeof blocked !== "string" || !blocked) return "unknown";
  try {
    const url = new URL(blocked);
    const scheme = url.protocol.slice(0, -1).toLowerCase();
    // Browser extensions: the id would reveal which extensions the person uses.
    if (scheme.endsWith("-extension")) return "extension";
    if (scheme === "data" || scheme === "blob") return scheme;
    if (/^[a-z0-9.-]{1,100}(:\d{1,5})?$/i.test(url.host)) return url.host.toLowerCase();
    return !url.host && /^[a-z-]{1,20}$/.test(scheme) ? scheme : "unknown";
  } catch {
    return /^[a-z-]{1,20}$/i.test(blocked) ? blocked.toLowerCase() : "unknown";
  }
}

const directiveOf = (value: unknown) =>
  typeof value === "string" && /^[a-z-]{1,40}/i.test(value)
    ? value.match(/^[a-z-]{1,40}/i)![0].toLowerCase()
    : "unknown";

/**
 * Reads the body in both formats (report-uri: {"csp-report": {...}}; Reporting API: [{type,
 * body}]) and returns only the directive and domain of each report.
 */
export function summarizeCspReport(body: unknown): { directive: string; blocked: string }[] {
  const items: Raw[] = [];
  if (Array.isArray(body)) {
    for (const entry of body.slice(0, MAX_REPORTS)) {
      const inner = (entry as Raw)?.body;
      if (inner && typeof inner === "object") items.push(inner as Raw);
    }
  } else if (body && typeof body === "object") {
    const inner = (body as Raw)["csp-report"];
    if (inner && typeof inner === "object") items.push(inner as Raw);
  }
  return items.map((r) => ({
    directive: directiveOf(
      r["effective-directive"] ?? r.effectiveDirective ?? r["violated-directive"],
    ),
    blocked: blockedOrigin(r["blocked-uri"] ?? r.blockedURL),
  }));
}
