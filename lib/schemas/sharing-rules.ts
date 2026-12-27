import * as z from "zod";

// Admin › Auto-sharing, in the browser and on the server. The messages are translation keys
// (Management.rules.form.*).

export const RULE_KINDS = ["PROJECT", "EXTERNAL", "ALL"] as const;

export const sharingRuleSchema = z
  .object({
    kind: z.enum(RULE_KINDS),
    projectId: z.string().min(1).nullable(),
    team: z.boolean(),
    externals: z.boolean(),
    memberIds: z.array(z.string().min(1)).max(500),
    includeTasks: z.boolean(),
    includeTranscript: z.boolean(),
  })
  // Only project rules have a project and a team.
  .transform((rule) => (rule.kind === "PROJECT" ? rule : { ...rule, projectId: null, team: false }))
  .refine((rule) => rule.kind !== "PROJECT" || rule.projectId, {
    path: ["projectId"],
    error: "projectRequired",
  })
  .refine((rule) => rule.memberIds.length > 0 || rule.externals || rule.team, {
    path: ["memberIds"],
    error: "noRecipients",
  });

export type SharingRuleInput = z.input<typeof sharingRuleSchema>;
