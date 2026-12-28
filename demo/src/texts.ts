import type { AppLocale } from "@/i18n/routing";
import en from "../messages/en.json";
import pt from "../messages/pt.json";

/** Texts that only exist in the demo; the others are the app's (messages/). */
export const TEXTS: Record<AppLocale, typeof pt> = { pt, en };
