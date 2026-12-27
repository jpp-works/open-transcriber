import "server-only";
import type { Prisma, TaskStatus } from "@/generated/prisma/client";
import type { IsoDate } from "@/lib/dates";
import type { MemberCtx } from "@/server/auth/context";
import { can, taskAssignees } from "@/server/auth/permissions";
import { visibleMeetings } from "./meetings";
import type { ScopedDb } from "./scoped";

// Tasks › board. My tasks: those the person owns. Assigned by me: those they created for others.
// Team: for the PM, those of the projects they manage; for the admin, all. A user only has "My
// tasks". Sorted by due date (none at the end); in "Done", most recent first.

export type TaskView = "mine" | "byMe" | "team";

export type BoardFilters = {
  view: TaskView;
  q: string;
  /** Project id, "none" or null (all). */
  project: string | null;
  /** Owner (Assigned by me and Team), or null. */
  person: string | null;
};

export type BoardTask = {
  id: string;
  text: string;
  notes: string | null;
  status: TaskStatus;
  dueDate: IsoDate | null;
  doneAt: string | null;
  owner: { id: string; name: string };
  /** "Mentioned": who the AI heard taking the task, when they are not a colleague. */
  mentionedName: string | null;
  project: { id: string; code: string } | null;
  meeting: { id: string; title: string; at: string; canOpen: boolean } | null;
  /** Who created it (null: suggested by the AI summary). */
  createdBy: string | null;
  createdAt: string;
  canUpdate: boolean;
};

/** The views the person has. */
export function taskViews(ctx: MemberCtx): TaskView[] {
  return ctx.role === "USER" ? ["mine"] : ["mine", "byMe", "team"];
}

export async function loadTaskBoard(
  db: ScopedDb,
  ctx: MemberCtx,
  filters: BoardFilters,
): Promise<BoardTask[]> {
  const view = taskViews(ctx).includes(filters.view) ? filters.view : "mine";
  const scope: Prisma.TaskWhereInput =
    view === "mine"
      ? { ownerId: ctx.memberId }
      : view === "byMe"
        ? { createdById: ctx.memberId, ownerId: { not: ctx.memberId } }
        : ctx.role === "ADMIN"
          ? {}
          : { projectId: { in: [...ctx.managedProjectIds] } };
  const q = filters.q.trim();
  const tasks = await db.task.findMany({
    where: {
      AND: [
        scope,
        q
          ? {
              OR: [
                { text: { contains: q, mode: "insensitive" } },
                { notes: { contains: q, mode: "insensitive" } },
              ],
            }
          : {},
        filters.project === "none"
          ? { projectId: null }
          : filters.project
            ? { projectId: filters.project }
            : {},
        filters.person && view !== "mine" ? { ownerId: filters.person } : {},
      ],
    },
    include: {
      owner: { select: { id: true, user: { select: { name: true } } } },
      createdBy: { select: { user: { select: { name: true } } } },
      project: { select: { id: true, code: true } },
      meeting: { select: { id: true, title: true, startAt: true, createdAt: true } },
    },
    orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
    take: 1000,
  });

  // The source meetings the person can open.
  const meetingIds = [...new Set(tasks.flatMap((t) => (t.meetingId ? [t.meetingId] : [])))];
  const visible = new Set(
    (
      await db.meeting.findMany({
        where: { AND: [{ id: { in: meetingIds } }, visibleMeetings(ctx)] },
        select: { id: true },
      })
    ).map((m) => m.id),
  );

  return tasks.map((t) => ({
    id: t.id,
    text: t.text,
    notes: t.notes,
    status: t.status,
    dueDate: t.dueDate?.toISOString().slice(0, 10) ?? null,
    doneAt: t.doneAt?.toISOString() ?? null,
    owner: { id: t.owner.id, name: t.owner.user.name },
    mentionedName: t.mentionedName,
    project: t.project,
    meeting: t.meeting
      ? {
          id: t.meeting.id,
          title: t.meeting.title,
          at: (t.meeting.startAt ?? t.meeting.createdAt).toISOString(),
          canOpen: visible.has(t.meeting.id),
        }
      : null,
    createdBy: t.createdBy?.user.name ?? null,
    createdAt: t.createdAt.toISOString(),
    canUpdate: can(ctx, "task.update", { projectId: t.projectId, assigneeMemberId: t.ownerId }),
  }));
}

/** What the panel needs: colleagues (owner) and projects. */
export async function loadTaskOptions(db: ScopedDb, ctx: MemberCtx) {
  const [members, projects] = await Promise.all([
    db.member.findMany({
      where: { status: "ACTIVE" },
      select: { id: true, user: { select: { name: true } } },
      orderBy: { user: { name: "asc" } },
    }),
    db.project.findMany({ select: { id: true, code: true, name: true }, orderBy: { code: "asc" } }),
  ]);
  return {
    assignees: taskAssignees(ctx) === "anyone" ? ("anyone" as const) : ("self" as const),
    people: members.map((m) => ({ id: m.id, name: m.user.name })),
    projects,
  };
}
