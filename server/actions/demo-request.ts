"use server";

import { headers } from "next/headers";
import { routing, type AppLocale } from "@/i18n/routing";
import {
  clientIp,
  demoRequestIpLimiter,
  demoRequestOverallLimiter,
} from "@/server/demo/rate-limit";
import { submitDemoRequest, type DemoRequestResult } from "@/server/demo-requests/request";
import { sendEmail } from "@/server/email/send";

// Request a demo (landing page): open to everyone, without a session. The validation, the hidden
// field and the limits are in server/demo-requests/request.ts.

export async function requestDemoAction(
  locale: string,
  input: unknown,
): Promise<DemoRequestResult> {
  const pageLocale: AppLocale = routing.locales.includes(locale as AppLocale)
    ? (locale as AppLocale)
    : routing.defaultLocale;
  return submitDemoRequest(
    input,
    { locale: pageLocale, ip: clientIp(await headers()) },
    {
      to: process.env.DEMO_REQUEST_TO,
      // On localhost (development and tests) the local outbox is the expected one.
      canSend:
        Boolean(process.env.RESEND_API_KEY) ||
        (process.env.BETTER_AUTH_URL ?? "").startsWith("http://localhost"),
      send: sendEmail,
      perIp: demoRequestIpLimiter,
      overall: demoRequestOverallLimiter,
    },
  );
}
