import { scrubBreadcrumb, scrubEvent } from "./sentry-scrub";

// Shared Sentry options for the browser, server and edge. Only sends errors in production and only
// with a DSN; nothing leaves in development. No personal data (GDPR): in Sentry 11 sendDefaultPii
// no longer does anything, so all collection is turned off in dataCollection. No tracing:
// tracesSampleRate is left out on purpose. Even at 0, Sentry turns it on when an outside request
// asks for it, and traces included the conversations with Claude (transcripts and summaries).
export function sentryOptions() {
  const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
  return {
    dsn,
    enabled: process.env.NODE_ENV === "production" && Boolean(dsn),
    environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT ?? "production",
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
    },
    beforeSend: scrubEvent,
    beforeBreadcrumb: scrubBreadcrumb,
  } satisfies Parameters<typeof import("@sentry/nextjs").init>[0];
}
