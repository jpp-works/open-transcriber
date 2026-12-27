// Notice that must survive a page change (sign in, sign out, switch language, return from Microsoft
// or Google after connecting a calendar): the action leaves it in a short-lived cookie and the
// browser shows it on the next page, already in the right language. Not httpOnly: the browser reads
// and clears it.

export const FLASH_COOKIE = "tr-flash";
export const FLASH_MAX_AGE = 60;

export type Flash =
  | { kind: "signedIn"; name: string }
  | { kind: "signedOut" }
  | { kind: "localeChanged" }
  // OAuth return: the personal calendar or the assistant account, connected or not.
  | { kind: "calendar"; target: "personal" | "invites"; ok: boolean };

/** Reads the cookie value (already URL-decoded); null if it is not a valid notice. */
export function parseFlash(value: string | undefined): Flash | null {
  if (!value) return null;
  try {
    const flash = JSON.parse(value) as Partial<Flash>;
    if (flash.kind === "signedIn" && typeof flash.name === "string") {
      return { kind: "signedIn", name: flash.name };
    }
    if (flash.kind === "signedOut" || flash.kind === "localeChanged") return { kind: flash.kind };
    if (
      flash.kind === "calendar" &&
      (flash.target === "personal" || flash.target === "invites") &&
      typeof flash.ok === "boolean"
    ) {
      return { kind: "calendar", target: flash.target, ok: flash.ok };
    }
  } catch {
    // Broken value: ignored.
  }
  return null;
}

/** The cookie value, encoded the way the browser reads it (decodeURIComponent). */
export const flashCookieValue = (flash: Flash) => encodeURIComponent(JSON.stringify(flash));

/** The first name, for "Hello, Ana." */
export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? "";
