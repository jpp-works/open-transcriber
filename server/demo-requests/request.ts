import "server-only";
import * as z from "zod";
import type { AppLocale } from "@/i18n/routing";
import { demoRequestSchema } from "@/lib/schemas/demo-request";
import { demoRequestEmail } from "@/server/email/templates";
import type { OutgoingEmail } from "@/server/email/send";
import type { RateLimiter } from "@/server/demo/rate-limit";

// Demo request on the landing page: arrives by email at DEMO_REQUEST_TO, with direct reply to the
// requester. Nothing stays in the database or in the logs: error messages never carry the name,
// email or company.

export type DemoRequestResult =
  { ok: true } | { ok: false; error: "invalid" | "tooMany" | "generic" };

export type DemoRequestDeps = {
  /** Where the requests go (DEMO_REQUEST_TO). */
  to: string | undefined;
  send: (email: OutgoingEmail) => Promise<void>;
  /** 5 valid requests per hour and per IP. */
  perIp: RateLimiter;
  /** 30 requests per hour in total (spam from many places). */
  overall: RateLimiter;
  now?: Date;
  /**
   * false when, outside the tests, the Resend key is missing: the request would end up in a file.
   */
  canSend?: boolean;
};

const destination = z.email();

export async function submitDemoRequest(
  input: unknown,
  { locale, ip }: { locale: AppLocale; ip: string },
  deps: DemoRequestDeps,
): Promise<DemoRequestResult> {
  const parsed = demoRequestSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { name, email, company, extra } = parsed.data;

  // The hidden field filled in is a robot: looks successful, but nothing goes out.
  if (extra) return { ok: true };

  // Without Resend in production the email would be written to the server's local outbox: fail
  // instead.
  if (deps.canSend === false) {
    console.error("demo request: RESEND_API_KEY is missing.");
    return { ok: false, error: "generic" };
  }

  const to = deps.to?.trim();
  if (!to || !destination.safeParse(to).success) {
    console.error("demo request: DEMO_REQUEST_TO is not set or is not an email.");
    return { ok: false, error: "generic" };
  }

  // Only requests that go out count: a failed send does not spend the limit.
  if (!deps.perIp.allows(ip) || !deps.overall.allows("all")) {
    if (!deps.overall.allows("all")) {
      console.warn("demo request: limit of 30 per hour reached.");
    }
    return { ok: false, error: "tooMany" };
  }

  try {
    await deps.send(
      await demoRequestEmail(to, {
        name,
        email,
        company,
        locale,
        at: deps.now ?? new Date(),
      }),
    );
    deps.perIp.hit(ip);
    deps.overall.hit("all");
    return { ok: true };
  } catch {
    // Without the error: Resend's answer may contain the requester's email.
    console.error("demo request: sending the email failed.");
    return { ok: false, error: "generic" };
  }
}
