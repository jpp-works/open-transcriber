import type { CompanySettings } from "@/generated/prisma/client";

// Defaults of the assistant and the summary, used until the admin changes them in Admin › Assistant
// and integrations. The message and name follow the company's default language.
export const BOT_DEFAULTS = {
  waitingRoomMinutes: 10,
  joinMessage: {
    pt: "Informamos que a presente reunião está a ser gravada e transcrita para efeitos de registo. O resumo será partilhado com os participantes.",
    en: "Please note that this meeting is being recorded and transcribed for record-keeping. The summary will be shared with participants.",
  },
  botName: (company: string, locale: BotLocale) =>
    `${locale === "en" ? "Notes" : "Notas"} · ${company}`.slice(0, 100),
};

type BotLocale = "pt" | "en";

/** The company's default language (`Company.defaultLocale`); anything other than "en" is PT. */
function botLocale(defaultLocale: string): BotLocale {
  return defaultLocale === "en" ? "en" : "pt";
}

/** Accepted waiting room times. */
export const WAITING_ROOM_OPTIONS = [5, 10, 15] as const;

export type EffectiveSettings = {
  botName: string;
  joinMessage: string;
  waitingRoomMinutes: number;
  autoJoin: boolean;
  summaryInstructions: string | null;
  include: { decisions: boolean; tasks: boolean; openPoints: boolean };
  /** null: the meeting's language. */
  summaryLanguage: "pt" | "en" | null;
  calendars: { google: boolean; microsoft: boolean };
};

/** The company's settings, with the defaults for whatever was not changed. */
export function effectiveSettings(
  company: { name: string; defaultLocale: string },
  settings: CompanySettings | null,
): EffectiveSettings {
  const language = settings?.summaryLanguage;
  const locale = botLocale(company.defaultLocale);
  return {
    botName: settings?.botName?.trim() || BOT_DEFAULTS.botName(company.name, locale),
    joinMessage: settings?.botJoinMessage?.trim() || BOT_DEFAULTS.joinMessage[locale],
    waitingRoomMinutes: settings?.waitingRoomMinutes ?? BOT_DEFAULTS.waitingRoomMinutes,
    autoJoin: settings?.autoJoin ?? true,
    summaryInstructions: settings?.summaryInstructions?.trim() || null,
    include: {
      decisions: settings?.summaryIncludeDecisions ?? true,
      tasks: settings?.summaryIncludeTasks ?? true,
      openPoints: settings?.summaryIncludeOpenPoints ?? true,
    },
    summaryLanguage: language === "pt" || language === "en" ? language : null,
    calendars: {
      google: settings?.googleCalendarEnabled ?? false,
      microsoft: settings?.microsoftCalendarEnabled ?? false,
    },
  };
}
