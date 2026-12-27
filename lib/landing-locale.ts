import type { AppLocale } from "@/i18n/routing";

/**
 * Landing page language for anyone arriving without a session: what they chose in the switcher;
 * otherwise PT if the browser prefers Portuguese and EN in every other case. The rest of the app
 * still defaults to PT.
 */
export function landingLocale(
  chosen: string | undefined,
  acceptLanguage: string | null,
): AppLocale {
  if (chosen === "pt" || chosen === "en") return chosen;
  const preferred = (acceptLanguage ?? "")
    .split(",")
    .map((part, index) => {
      const [tag = "", ...rest] = part.trim().split(";");
      const q = Number(
        rest
          .find((r) => r.trim().startsWith("q="))
          ?.trim()
          .slice(2) ?? 1,
      );
      return { tag: tag.trim().toLowerCase(), q: Number.isNaN(q) ? 0 : q, index };
    })
    .filter((l) => l.tag && l.tag !== "*" && l.q > 0)
    .sort((a, b) => b.q - a.q || a.index - b.index)[0];
  return preferred?.tag.split("-")[0] === "pt" ? "pt" : "en";
}
