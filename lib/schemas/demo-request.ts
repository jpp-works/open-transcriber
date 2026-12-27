import * as z from "zod";

// Demo request on the landing page. Used in the browser (React Hook Form) and on the server. The
// messages are Landing.form.errors keys.

/** Strips line breaks, control and invisible characters, and collapses spaces. */
export const oneLine = (text: string) =>
  text
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const text = (max: number) =>
  z
    .string()
    .transform(oneLine)
    .pipe(z.string().min(1, { error: "required" }).max(max, { error: "tooLong" }));

export const demoRequestSchema = z.object({
  name: text(100),
  email: z
    .string()
    .trim()
    .pipe(z.string().min(1, { error: "required" }))
    .pipe(z.email({ error: "emailInvalid" }).max(254, { error: "tooLong" })),
  company: text(150),
  /** Hidden field: people do not see it; robots fill it in. */
  extra: z.string().max(500).optional(),
});

export type DemoRequestInput = z.input<typeof demoRequestSchema>;
