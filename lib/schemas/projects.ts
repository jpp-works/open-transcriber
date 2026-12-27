import * as z from "zod";

// Admin › Projects, in the browser and on the server. The messages are translation keys
// (Management.projects.errors.*).

export const projectSchema = z.object({
  code: z.string().trim().min(1, { error: "codeRequired" }).max(30, { error: "codeRequired" }),
  name: z.string().trim().min(1, { error: "nameRequired" }).max(120, { error: "nameRequired" }),
  /** Optional (internal projects). */
  client: z.string().trim().max(120, { error: "clientTooLong" }),
});

export type ProjectInput = z.infer<typeof projectSchema>;

/** "Save changes": the PMs and the team as they should end up. */
export const projectTeamSchema = z
  .object({
    projectId: z.string().min(1),
    pmIds: z.array(z.string().min(1)).max(200),
    memberIds: z.array(z.string().min(1)).max(500),
  })
  // Each person is either PM or on the team, never both (the database enforces it too).
  .refine((v) => !v.pmIds.some((id) => v.memberIds.includes(id)), { error: "pmAndMember" });

export type ProjectTeam = z.infer<typeof projectTeamSchema>;

/**
 * Suggested code for a new project: the next number of the year, "2026-015" after "2026-014". Only
 * a suggestion; it can be changed.
 */
export function nextProjectCode(codes: string[], year: number): string {
  const numbers = codes
    .map((code) => code.match(/^(\d{4})-(\d{3})$/))
    .filter((m) => m !== null && Number(m[1]) === year)
    .map((m) => Number(m![2]));
  const next = Math.max(0, ...numbers) + 1;
  return `${year}-${String(next).padStart(3, "0")}`;
}
