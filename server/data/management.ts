import "server-only";
import type { AccessRole, MemberStatus } from "@/generated/prisma/client";
import { startOfMonthInLisbon } from "@/lib/dates";
import type { ScopedDb } from "./scoped";

// Data for Admin › Users and Projects. Always reads with the client scoped to the session's
// company; only the admin gets here.

export type MemberRow = {
  id: string;
  name: string;
  email: string;
  jobTitle: string;
  access: AccessRole;
  status: MemberStatus;
  /** This month's meetings where they were present (sent the assistant or took part). */
  meetingsThisMonth: number;
  /** Projects where they are PM (managed in the Projects tab). */
  pmProjectIds: string[];
  /** Projects where they are on the team ("Projects with access"). */
  memberProjectIds: string[];
  /** Names of participants without an email linked to this person, still in force. */
  /** rejected: "this name is not this person" (unlinked in a meeting). */
  aliases: { id: string; name: string; rejected: boolean }[];
};

export type ProjectRow = {
  id: string;
  code: string;
  name: string;
  client: string | null;
  /** The project's meetings. */
  meetings: number;
  pmIds: string[];
  memberIds: string[];
};

export async function loadMembers(db: ScopedDb, now: Date = new Date()): Promise<MemberRow[]> {
  const since = startOfMonthInLisbon(now);
  const [members, meetings] = await Promise.all([
    db.member.findMany({
      // In the order they joined the company.
      orderBy: { createdAt: "asc" },
      include: {
        user: { select: { name: true, email: true } },
        managedProjects: { select: { projectId: true } },
        projects: { select: { projectId: true } },
        participantAliases: {
          where: { removedAt: null },
          orderBy: { createdAt: "asc" },
          select: { id: true, displayName: true, rejected: true },
        },
      },
    }),
    db.meeting.findMany({
      where: { createdAt: { gte: since } },
      select: { sentById: true, participants: { select: { memberId: true } } },
    }),
  ]);
  // Each meeting counts once per person, even if they both sent the assistant and took part.
  const count = new Map<string, number>();
  for (const meeting of meetings) {
    const present = new Set([
      meeting.sentById,
      ...meeting.participants.flatMap((p) => (p.memberId ? [p.memberId] : [])),
    ]);
    for (const id of present) count.set(id, (count.get(id) ?? 0) + 1);
  }
  return members.map((m) => ({
    id: m.id,
    name: m.user.name,
    email: m.user.email,
    jobTitle: m.jobTitle,
    access: m.access,
    status: m.status,
    meetingsThisMonth: count.get(m.id) ?? 0,
    pmProjectIds: m.managedProjects.map((p) => p.projectId),
    memberProjectIds: m.projects.map((p) => p.projectId),
    aliases: m.participantAliases.map((a) => ({
      id: a.id,
      name: a.displayName,
      rejected: a.rejected,
    })),
  }));
}

export async function loadProjects(db: ScopedDb): Promise<ProjectRow[]> {
  const projects = await db.project.findMany({
    include: {
      managers: { select: { memberId: true }, orderBy: { createdAt: "asc" } },
      members: { select: { memberId: true }, orderBy: { createdAt: "asc" } },
      _count: { select: { meetings: true } },
    },
    // In the order they were created.
    orderBy: { createdAt: "asc" },
  });
  return projects.map((p) => ({
    id: p.id,
    code: p.code,
    name: p.name,
    client: p.client,
    meetings: p._count.meetings,
    pmIds: p.managers.map((m) => m.memberId),
    memberIds: p.members.map((m) => m.memberId),
  }));
}

export type SharingRuleRow = {
  id: string;
  kind: "PROJECT" | "EXTERNAL" | "ALL";
  projectId: string | null;
  projectName: string | null;
  team: boolean;
  externals: boolean;
  includeTasks: boolean;
  includeTranscript: boolean;
  enabled: boolean;
  people: { id: string; name: string }[];
};

/** Admin › Auto-sharing: the rules, in the order they were created. */
export async function loadSharingRules(db: ScopedDb): Promise<SharingRuleRow[]> {
  const rules = await db.sharingRule.findMany({
    orderBy: { createdAt: "asc" },
    include: {
      project: { select: { name: true } },
      people: { select: { member: { select: { id: true, user: { select: { name: true } } } } } },
    },
  });
  return rules.map((r) => ({
    id: r.id,
    kind: r.kind,
    projectId: r.projectId,
    projectName: r.project?.name ?? null,
    team: r.team,
    externals: r.externals,
    includeTasks: r.includeTasks,
    includeTranscript: r.includeTranscript,
    enabled: r.enabled,
    people: r.people
      .map((p) => ({ id: p.member.id, name: p.member.user.name }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  }));
}
