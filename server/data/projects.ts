import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import type { MemberCtx } from "@/server/auth/context";
import { projectChoice, type MeetingRelation } from "@/server/auth/permissions";
import type { ScopedDb } from "./scoped";

// Projects a person can choose for a meeting: when sending the assistant, in the Calendar and in
// the meeting itself. The rule is in permissions.ts; here the teams and names are read.

export type ProjectOption = { id: string; code: string; name: string };
export type ProjectOptions = {
  projects: ProjectOption[];
  /** May leave the meeting without a project. */
  none: boolean;
};

async function choiceOf(db: ScopedDb, ctx: MemberCtx, relation: MeetingRelation) {
  const team = await db.projectMember.findMany({
    where: { memberId: ctx.memberId },
    select: { projectId: true },
  });
  return projectChoice(ctx, relation, new Set(team.map((p) => p.projectId)));
}

/** The selector's list. The current project always appears, so it is clear which one it is. */
export async function loadProjectOptions(
  db: ScopedDb,
  ctx: MemberCtx,
  relation: MeetingRelation,
  currentId: string | null = null,
): Promise<ProjectOptions> {
  const choice = await choiceOf(db, ctx, relation);
  const projects = await db.project.findMany({
    where:
      choice.projects === "all"
        ? {}
        : { id: { in: [...choice.projects, ...(currentId ? [currentId] : [])] } },
    select: { id: true, code: true, name: true },
    orderBy: { code: "asc" },
  });
  return { projects, none: choice.none };
}

/** What happens to the meeting because of the project, for the notice when choosing it. */
export type ProjectSharing = {
  /** There is a PM, other than the person themselves, who gains access. */
  manager: boolean;
  /** The project's auto-sharing: with colleagues, by external email, with the transcript. */
  colleagues: boolean;
  externals: boolean;
  transcript: boolean;
};

/**
 * Only for projects the person already sees, and only yes or no: no names or rules (those belong
 * to the admin). The company's general rules stay out, because they apply with or without a
 * project. Simplification: does not check whether the team is empty or whether everyone already
 * has access; that is why the text says "may".
 */
export async function loadProjectSharing(
  db: ScopedDb,
  ctx: MemberCtx,
  projectIds: string[],
): Promise<Record<string, ProjectSharing>> {
  const [managers, rules] = await Promise.all([
    db.projectManager.findMany({
      where: {
        projectId: { in: projectIds },
        // An admin already sees everything; anyone who has not accepted the invitation yet gets
        // access on signing in.
        member: { access: "PM", status: { not: "INACTIVE" }, id: { not: ctx.memberId } },
      },
      select: { projectId: true },
    }),
    db.sharingRule.findMany({
      where: { kind: "PROJECT", enabled: true, projectId: { in: projectIds } },
      select: {
        projectId: true,
        team: true,
        externals: true,
        includeTranscript: true,
        _count: { select: { people: true } },
      },
    }),
  ]);
  const sharing = projectIds.map((id) => {
    const own = rules.filter((r) => r.projectId === id);
    return [
      id,
      {
        manager: managers.some((m) => m.projectId === id),
        colleagues: own.some((r) => r.team || r._count.people > 0),
        externals: own.some((r) => r.externals),
        transcript: own.some((r) => r.includeTranscript),
      },
    ] as const;
  });
  return Object.fromEntries(sharing);
}

/**
 * Checks on the server a choice coming from the browser (null = no project): "notFound" if the
 * project does not exist in the company, "forbidden" if the person cannot choose it.
 */
export async function checkProjectChoice(
  db: ScopedDb,
  ctx: MemberCtx,
  relation: MeetingRelation,
  projectId: string | null,
): Promise<"ok" | "notFound" | "forbidden"> {
  if (projectId && !(await db.project.findFirst({ where: { id: projectId } }))) return "notFound";
  const choice = await choiceOf(db, ctx, relation);
  const allowed = projectId
    ? choice.projects === "all" || choice.projects.has(projectId)
    : choice.none;
  return allowed ? "ok" : "forbidden";
}

/**
 * The same for whoever sends the assistant from the calendar, where there may be no session (the
 * sync): can the person choose this project for a meeting of theirs?
 */
export async function senderCanChoose(
  tx: Prisma.TransactionClient,
  sender: { companyId: string; memberId: string },
  projectId: string,
) {
  const member = await tx.member.findFirst({
    where: { companyId: sender.companyId, id: sender.memberId },
    select: {
      access: true,
      managedProjects: { select: { projectId: true } },
      projects: { select: { projectId: true } },
    },
  });
  if (!member) return false;
  const ids = (rows: { projectId: string }[]) => new Set(rows.map((p) => p.projectId));
  const subject = {
    role: member.access,
    memberId: sender.memberId,
    managedProjectIds: ids(member.managedProjects),
  };
  const choice = projectChoice(subject, "present", ids(member.projects));
  return choice.projects === "all" || choice.projects.has(projectId);
}
