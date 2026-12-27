import * as z from "zod";
import { routing } from "@/i18n/routing";

// Developer panel › New company, in the browser and on the server. The messages are translation
// keys (Developer.create.errors.*).

export const newCompanySchema = z.object({
  companyName: z
    .string()
    .trim()
    .min(1, { error: "companyNameRequired" })
    .max(80, { error: "companyNameRequired" }),
  /** Language for anyone signing in for the first time (and of the invitation to the admin). */
  defaultLocale: z.enum(routing.locales),
  adminName: z
    .string()
    .trim()
    .min(1, { error: "adminNameRequired" })
    .max(80, { error: "adminNameRequired" }),
  adminEmail: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.email({ error: "emailInvalid" })),
});

export type NewCompany = z.infer<typeof newCompanySchema>;
