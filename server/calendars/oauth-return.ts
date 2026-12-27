import "server-only";
import { routing } from "@/i18n/routing";
import { FLASH_COOKIE, FLASH_MAX_AGE, flashCookieValue } from "@/lib/flash";

// OAuth return: the assistant account goes back to Admin (assistant tab) and the personal calendar
// to the Calendar, with the "connected" or "could not connect" notice in a short-lived cookie
// (lib/flash.ts), shown once by the browser. The response is built by hand: the headers of
// Response.redirect cannot be changed.

type Locale = (typeof routing.locales)[number];

export function oauthReturn(
  base: string,
  locale: Locale,
  target: "personal" | "invites",
  ok: boolean,
): Response {
  const path =
    target === "invites"
      ? `${routing.pathnames["/management"][locale]}?separador=assistente`
      : routing.pathnames["/calendar"][locale];
  const cookie = [
    `${FLASH_COOKIE}=${flashCookieValue({ kind: "calendar", target, ok })}`,
    "Path=/",
    `Max-Age=${FLASH_MAX_AGE}`,
    "SameSite=Lax",
    ...(process.env.NODE_ENV === "production" ? ["Secure"] : []),
  ].join("; ");
  return new Response(null, {
    status: 302,
    headers: { Location: `${base}/${locale}${path}`, "Set-Cookie": cookie },
  });
}
