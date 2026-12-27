import * as Sentry from "@sentry/nextjs";
import * as z from "zod";
import { navigationStarted } from "@/lib/navigation-progress";
import { sentryOptions } from "@/lib/sentry";

// In the browser, Zod does not try `new Function` (the CSP without 'unsafe-eval' counted it as a
// violation, even with no effect); it validates the same way, just without the compiled version.
z.config({ jitless: true });

Sentry.init(sentryOptions());

export function onRouterTransitionStart(href: string, navigationType: string) {
  Sentry.captureRouterTransitionStart(href, navigationType);
  navigationStarted(href);
}
