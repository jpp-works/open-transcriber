import * as z from "zod";

// Admin › Assistant and integrations, in the browser and on the server. The messages are
// translation keys (Management.assistant.errors.*).

export const botSettingsSchema = z.object({
  botName: z.string().trim().min(1, { error: "nameRequired" }).max(100, { error: "nameTooLong" }),
  joinMessage: z
    .string()
    .trim()
    .min(1, { error: "messageRequired" })
    // Limite do chat do Google Meet (docs.recall.ai).
    .max(500, { error: "messageTooLong" }),
  waitingRoomMinutes: z.union([z.literal(5), z.literal(10), z.literal(15)]),
  autoJoin: z.boolean(),
});

export type BotSettingsInput = z.infer<typeof botSettingsSchema>;

export const summarySettingsSchema = z.object({
  instructions: z.string().trim().max(4000, { error: "instructionsTooLong" }),
  includeDecisions: z.boolean(),
  includeTasks: z.boolean(),
  includeOpenPoints: z.boolean(),
  /** "same": the meeting's language. */
  language: z.enum(["same", "pt", "en"]),
});

export type SummarySettingsInput = z.infer<typeof summarySettingsSchema>;

// Admin › Settings: company name, logo, default language and time zone. Messages in
// Management.settings.errors.*.

/** Offered time zones; one already stored outside this list still appears. */
export const TIME_ZONES = [
  "Europe/Lisbon",
  "Atlantic/Azores",
  "Africa/Luanda",
  "America/Sao_Paulo",
] as const;

const isTimeZone = (value: string) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
};

export const companySettingsSchema = z.object({
  companyName: z
    .string()
    .trim()
    .min(1, { error: "nameRequired" })
    .max(80, { error: "nameTooLong" }),
  showLogo: z.boolean(),
  defaultLocale: z.enum(["pt", "en"]),
  timeZone: z.string().refine(isTimeZone),
});

export type CompanySettingsInput = z.infer<typeof companySettingsSchema>;

/** Logo: PNG or SVG up to 1 MB (checked by content, on the server). */
export const LOGO_MAX_BYTES = 1024 * 1024;
export const LOGO_TYPES = ["image/png", "image/svg+xml"] as const;
