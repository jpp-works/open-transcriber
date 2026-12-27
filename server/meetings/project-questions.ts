import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/server/data/db";
import { applySharingRules, type ExternalShare } from "./auto-share";

// Project chosen after the summary: the app asks two separate questions to whoever chose it. 1.
// "Generate again with the project context?", only if the project has a brief. 2. "Apply this
// project's auto-sharing?", only if that project's "belongs to a project" rules have someone new to
// send to. Neither appears before the summary is ready, if the summary failed or without a project.

export type ProjectQuestions = {
  /** Question 1; `editedByHand`: the current version was edited by a person (warns). */
  regenerate: { editedByHand: boolean } | null;
  /** Question 2: how many colleagues and external emails will receive it. */
  sharing: { colleagues: number; emails: number } | null;
};

/** The project's current brief, if it has text. */
export async function currentBrief(companyId: string, projectId: string) {
  const brief = await prisma.projectBrief.findFirst({
    where: { companyId, projectId },
    orderBy: { number: "desc" },
    select: { text: true },
  });
  return brief?.text.trim() || null;
}

/** What "this project's" sharing would do now (without sharing anything). */
export async function projectSharingPreview(meetingId: string) {
  const plan = await prisma.$transaction((tx) =>
    applySharingRules(tx, meetingId, { onlyProject: true, dryRun: true }),
  );
  return {
    colleagues: plan.memberIds.length,
    emails: plan.external.reduce((n, group) => n + group.emails.length, 0),
  };
}

/**
 * The questions to ask after the meeting moves to `projectId`. null: none (the summary is not
 * ready, failed, or the meeting is already in another project).
 */
export async function projectQuestions(
  companyId: string,
  meetingId: string,
  projectId: string | null,
): Promise<ProjectQuestions | null> {
  if (!projectId) return null;
  const meeting = await prisma.meeting.findFirst({
    where: { id: meetingId, companyId },
    select: { projectId: true, summaryState: true },
  });
  if (!meeting || meeting.projectId !== projectId || meeting.summaryState !== "DONE") return null;
  const [brief, last, sharing] = await Promise.all([
    currentBrief(companyId, projectId),
    prisma.summaryVersion.findFirst({
      where: { meetingId },
      orderBy: { number: "desc" },
      select: { authorId: true },
    }),
    projectSharingPreview(meetingId),
  ]);
  const questions: ProjectQuestions = {
    regenerate: brief ? { editedByHand: !!last?.authorId } : null,
    sharing: sharing.colleagues + sharing.emails > 0 ? sharing : null,
  };
  return questions.regenerate || questions.sharing ? questions : null;
}

export type Question = "regenerate" | "sharing";
type Tx = Prisma.TransactionClient;

/**
 * The question is still unanswered by this person: the meeting's last project change was theirs,
 * to this project, after the first summary, and this question has had no answer since. Prevents
 * repeating "Generate again" or the sharing at will and, with the meeting locked, two simultaneous
 * answers from sending the emails twice.
 */
export async function questionOpen(
  tx: Tx,
  input: { companyId: string; meetingId: string; projectId: string; userId: string },
  question: Question,
) {
  const { companyId, meetingId, projectId, userId } = input;
  const first = await tx.summaryVersion.findFirst({
    where: { companyId, meetingId },
    orderBy: { number: "asc" },
    select: { createdAt: true },
  });
  if (!first) return false;
  const change = await tx.auditLog.findFirst({
    where: { companyId, entityType: "Meeting", entityId: meetingId, action: "meeting.project" },
    orderBy: [{ at: "desc" }, { id: "desc" }],
    select: { at: true, actorUserId: true, after: true },
  });
  const chosen = (change?.after as { projectId?: string | null } | null)?.projectId;
  if (!change || change.actorUserId !== userId || chosen !== projectId) return false;
  if (change.at < first.createdAt) return false;
  const answers = await tx.auditLog.findMany({
    where: {
      companyId,
      entityType: "Meeting",
      entityId: meetingId,
      action: "meeting.projectQuestion",
      at: { gte: change.at },
    },
    select: { after: true },
  });
  return !answers.some((a) => (a.after as { question?: string } | null)?.question === question);
}

/** "Yes" to question 2, already inside the locked transaction: only this project's rules. */
export function applyProjectSharing(tx: Tx, meetingId: string, sharedById: string) {
  return applySharingRules(tx, meetingId, { onlyProject: true, sharedById }) as Promise<{
    memberIds: string[];
    external: ExternalShare[];
  }>;
}
