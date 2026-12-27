import * as z from "zod";

// User panel (Admin › Users), in the browser (React Hook Form) and on the server. The messages are
// translation keys (Management.users.errors.*).

export const memberSchema = z.object({
  name: z.string().trim().min(1, { error: "nameRequired" }).max(120, { error: "nameRequired" }),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.email({ error: "emailInvalid" })),
  /** Optional (e.g. Structural engineer). */
  jobTitle: z.string().trim().max(120, { error: "jobTitleTooLong" }),
  access: z.enum(["USER", "PM", "ADMIN"]),
  /** Projects where the person is on the team (PM projects are managed in the Projects tab). */
  projectIds: z.array(z.string().min(1)).max(500),
  active: z.boolean(),
});

export type MemberInput = z.infer<typeof memberSchema>;
