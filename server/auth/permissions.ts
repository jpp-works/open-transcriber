// Permissions by role, in a single place. Pure functions: the caller says how the person relates to
// the meeting or task (read from the database); here it is only decided.

export type Role = "USER" | "PM" | "ADMIN" | "DEVELOPER";

export const CAPABILITIES = [
  // Meetings
  "meeting.view", // open the meeting (summary, transcript)
  "meeting.share", // share with colleagues and email external people; export
  "meeting.edit", // edit the summary, versions, decisions and notes
  "meeting.note.edit", // edit the text of a summary note (own notes only)
  "meeting.note.remove", // remove a summary note (own; admin and the project's PM, all)
  "meeting.personalSummary", // generate "For me"
  "bot.send", // send the bot by link, remove the bot they sent
  // Tasks
  "task.create", // create tasks (the owner depends on the role: see taskAssignees)
  "task.update", // change, move or mark as done (scope: project and owner)
  "tasks.teamView", // "Team" and "Assigned by me" views on the board
  // Projects
  "project.context", // project documents and brief: admin and that project's PM
  // Admin
  "management.access", // Admin tab: users, projects, rules, bot, settings
  // Platform
  "platform.companies", // developer panel (never sees meetings or summaries)
] as const;

export type Capability = (typeof CAPABILITIES)[number];

/**
 * How the person in the session relates to a meeting. "present": participant or whoever sent the
 * bot; "shared": only received it as shared (reads and generates "For me", nothing else); "none":
 * neither (may still see it as admin or the project's PM).
 */
export type MeetingRelation = "present" | "shared" | "none";

/** The minimum the permissions need to know about who is in the session. */
export type PermissionSubject = {
  role: Role;
  /** Person in the company (empty for the developer). */
  memberId: string | null;
  /** Projects where they are PM. */
  managedProjectIds: ReadonlySet<string>;
};

export type PermissionScope = {
  /** Project of the meeting or task (null = no project). */
  projectId?: string | null;
  /** Relation to the meeting concerned. */
  meeting?: MeetingRelation;
  /** Owner of the task concerned. */
  assigneeMemberId?: string;
  /** Who wrote the note concerned (read from the stored version, never from the browser). */
  noteAuthorId?: string;
};

const MEMBER_ROLES = new Set<Role>(["USER", "PM", "ADMIN"]);

/** PM of this project (with no project concerned, a PM gains nothing from being PM). */
function managesProject(subject: PermissionSubject, projectId: string | null | undefined) {
  return subject.role === "PM" && !!projectId && subject.managedProjectIds.has(projectId);
}

/** Admin, the project's PM or present: who can share and edit the meeting. */
function ownsMeeting(subject: PermissionSubject, scope: PermissionScope) {
  return (
    subject.role === "ADMIN" ||
    managesProject(subject, scope.projectId) ||
    scope.meeting === "present"
  );
}

function isNoteAuthor(subject: PermissionSubject, scope: PermissionScope) {
  return !!scope.noteAuthorId && scope.noteAuthorId === subject.memberId;
}

export function can(
  subject: PermissionSubject,
  capability: Capability,
  scope: PermissionScope = {},
): boolean {
  if (capability === "platform.companies") return subject.role === "DEVELOPER";
  // Everything else belongs to the company: the developer sees no meetings, tasks or Admin.
  if (!MEMBER_ROLES.has(subject.role)) return false;

  switch (capability) {
    case "management.access":
      return subject.role === "ADMIN";
    case "bot.send":
      return true;
    case "meeting.view":
    case "meeting.personalSummary":
      // Anyone it was shared with can also read it and generate their own "For me".
      return ownsMeeting(subject, scope) || scope.meeting === "shared";
    case "meeting.share":
    case "meeting.edit":
      return ownsMeeting(subject, scope);
    case "meeting.note.edit":
      // Notes: each person edits only their own.
      return ownsMeeting(subject, scope) && isNoteAuthor(subject, scope);
    case "meeting.note.remove":
      // Each person removes their own; the admin and the project's PM also other people's.
      return (
        ownsMeeting(subject, scope) &&
        (isNoteAuthor(subject, scope) ||
          subject.role === "ADMIN" ||
          managesProject(subject, scope.projectId))
      );
    case "task.create":
      // In a meeting, anyone it was only shared with cannot create tasks.
      if (scope.meeting !== undefined && !ownsMeeting(subject, scope)) return false;
      return true;
    case "task.update":
      // Admin: any task. PM: those of the projects they manage. Everyone: their own.
      if (subject.role === "ADMIN" || managesProject(subject, scope.projectId)) return true;
      return !!scope.assigneeMemberId && scope.assigneeMemberId === subject.memberId;
    case "project.context":
      return subject.role === "ADMIN" || managesProject(subject, scope.projectId);
    case "tasks.teamView":
      return subject.role === "ADMIN" || subject.role === "PM";
  }
}

/**
 * Who a person can assign a new task to: admin and PM to any colleague; a user only to themselves
 * (the Owner field is fixed on them).
 */
export function taskAssignees(subject: PermissionSubject): "anyone" | "self" | "none" {
  if (subject.role === "ADMIN" || subject.role === "PM") return "anyone";
  if (subject.role === "USER") return "self";
  return "none";
}

export type ProjectChoice = {
  projects: "all" | ReadonlySet<string>;
  /** May leave the meeting without a project. */
  none: boolean;
};

/**
 * Which projects a person can give to a meeting they can edit. Admin: all. Present (sent the
 * assistant or took part): the ones they manage and their team's. The project's PM who was not
 * present: only the ones they manage, and never "no project" (they would lose access to the
 * meeting).
 */
export function projectChoice(
  subject: PermissionSubject,
  relation: MeetingRelation,
  teamProjectIds: ReadonlySet<string>,
): ProjectChoice {
  if (subject.role === "ADMIN") return { projects: "all", none: true };
  if (!MEMBER_ROLES.has(subject.role)) return { projects: new Set(), none: false };
  const managed = subject.role === "PM" ? subject.managedProjectIds : new Set<string>();
  if (relation !== "present") return { projects: managed, none: false };
  return { projects: new Set([...managed, ...teamProjectIds]), none: true };
}

export class PermissionError extends Error {
  constructor(public readonly capability: Capability) {
    super(`No permission: ${capability}`);
    this.name = "PermissionError";
  }
}

export function assertCan(
  subject: PermissionSubject,
  capability: Capability,
  scope?: PermissionScope,
) {
  if (!can(subject, capability, scope)) throw new PermissionError(capability);
}
