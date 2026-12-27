import { describe, expect, it } from "vitest";
import {
  assertCan,
  can,
  PermissionError,
  projectChoice,
  taskAssignees,
  type PermissionSubject,
  type Role,
} from "./permissions";

// The permissions table, row by row.

const subject = (role: Role, managed: string[] = []): PermissionSubject => ({
  role,
  memberId: role === "DEVELOPER" ? null : `m-${role}`,
  managedProjectIds: new Set(managed),
});

const admin = subject("ADMIN");
const pm = subject("PM", ["aurora"]);
const user = subject("USER");
const developer = subject("DEVELOPER");

describe("see the meeting", () => {
  it("admin: all of them", () => {
    expect(can(admin, "meeting.view", { projectId: "outro", meeting: "none" })).toBe(true);
    expect(can(admin, "meeting.view", { projectId: null, meeting: "none" })).toBe(true);
  });

  it("PM: those of their projects, even without having been present", () => {
    expect(can(pm, "meeting.view", { projectId: "aurora", meeting: "none" })).toBe(true);
    expect(can(pm, "meeting.view", { projectId: "outro", meeting: "none" })).toBe(false);
    expect(can(pm, "meeting.view", { projectId: null, meeting: "none" })).toBe(false);
    // Outside their projects, like anyone else: present or shared.
    expect(can(pm, "meeting.view", { projectId: "outro", meeting: "present" })).toBe(true);
  });

  it("user: present, or shared with them", () => {
    expect(can(user, "meeting.view", { projectId: "aurora", meeting: "present" })).toBe(true);
    expect(can(user, "meeting.view", { projectId: "aurora", meeting: "shared" })).toBe(true);
    expect(can(user, "meeting.view", { projectId: "aurora", meeting: "none" })).toBe(false);
  });
});

describe("sharing, emailing and editing the summary", () => {
  for (const capability of ["meeting.share", "meeting.edit"] as const) {
    it(`${capability}: admin, the project's PM and attendees; never those it was only shared with`, () => {
      expect(can(admin, capability, { projectId: "outro", meeting: "none" })).toBe(true);
      expect(can(pm, capability, { projectId: "aurora", meeting: "none" })).toBe(true);
      expect(can(pm, capability, { projectId: "outro", meeting: "shared" })).toBe(false);
      expect(can(user, capability, { meeting: "present" })).toBe(true);
      expect(can(user, capability, { meeting: "shared" })).toBe(false);
    });
  }
});

describe("summary notes", () => {
  const mine = (who: PermissionSubject) => ({ noteAuthorId: who.memberId! });
  const others = { noteAuthorId: "m-outra" };

  it("each person edits and removes their own, if they can edit the meeting", () => {
    for (const action of ["meeting.note.edit", "meeting.note.remove"] as const) {
      expect(can(user, action, { meeting: "present", ...mine(user) })).toBe(true);
      expect(can(user, action, { meeting: "shared", ...mine(user) })).toBe(false);
      expect(can(user, action, { meeting: "none", ...mine(user) })).toBe(false);
    }
  });

  it("nobody edits the text of other people's notes, not even the admin or the PM", () => {
    expect(can(user, "meeting.note.edit", { meeting: "present", ...others })).toBe(false);
    expect(can(admin, "meeting.note.edit", { meeting: "none", ...others })).toBe(false);
    expect(can(pm, "meeting.note.edit", { projectId: "aurora", meeting: "none", ...others })).toBe(
      false,
    );
  });

  it("the admin and the project's PM remove other people's notes; others do not", () => {
    expect(
      can(admin, "meeting.note.remove", { projectId: "outro", meeting: "none", ...others }),
    ).toBe(true);
    expect(
      can(pm, "meeting.note.remove", { projectId: "aurora", meeting: "none", ...others }),
    ).toBe(true);
    expect(
      can(pm, "meeting.note.remove", { projectId: "outro", meeting: "present", ...others }),
    ).toBe(false);
    expect(can(user, "meeting.note.remove", { meeting: "present", ...others })).toBe(false);
  });

  it("without knowing who wrote the note, only the admin and the project's PM can remove it", () => {
    expect(can(user, "meeting.note.edit", { meeting: "present" })).toBe(false);
    expect(can(user, "meeting.note.remove", { meeting: "present" })).toBe(false);
    expect(can(admin, "meeting.note.remove", { meeting: "none" })).toBe(true);
  });
});

describe('generate "For me"', () => {
  it("everyone who sees the meeting, including those it was shared with", () => {
    expect(can(user, "meeting.personalSummary", { meeting: "shared" })).toBe(true);
    expect(can(user, "meeting.personalSummary", { meeting: "present" })).toBe(true);
    expect(can(user, "meeting.personalSummary", { meeting: "none" })).toBe(false);
  });
});

describe("tasks", () => {
  it("admin and PM assign to anyone; a user only to themselves", () => {
    expect(taskAssignees(admin)).toBe("anyone");
    expect(taskAssignees(pm)).toBe("anyone");
    expect(taskAssignees(user)).toBe("self");
    expect(taskAssignees(developer)).toBe("none");
  });

  it("anyone who only received the meeting as shared cannot create tasks in it", () => {
    expect(can(user, "task.create", { meeting: "shared" })).toBe(false);
    expect(can(user, "task.create", { meeting: "present" })).toBe(true);
    // Outside a meeting ("New task" on the board), anyone can create.
    expect(can(user, "task.create")).toBe(true);
  });

  it("admin changes any task; PM those of their projects; a user only their own", () => {
    expect(can(admin, "task.update", { projectId: "outro", assigneeMemberId: "m-outro" })).toBe(
      true,
    );
    expect(can(pm, "task.update", { projectId: "aurora", assigneeMemberId: "m-outro" })).toBe(true);
    expect(can(pm, "task.update", { projectId: "outro", assigneeMemberId: "m-outro" })).toBe(false);
    expect(can(pm, "task.update", { projectId: null, assigneeMemberId: "m-outro" })).toBe(false);
    // A PM can always change their own, whatever the project.
    expect(can(pm, "task.update", { projectId: "outro", assigneeMemberId: pm.memberId! })).toBe(
      true,
    );
    expect(can(user, "task.update", { assigneeMemberId: user.memberId! })).toBe(true);
    expect(can(user, "task.update", { assigneeMemberId: "m-outro" })).toBe(false);
    expect(can(user, "task.update")).toBe(false);
  });

  it("Team view: admin and PM only", () => {
    expect(can(admin, "tasks.teamView")).toBe(true);
    expect(can(pm, "tasks.teamView")).toBe(true);
    expect(can(user, "tasks.teamView")).toBe(false);
  });
});

describe("projects that can be given to a meeting", () => {
  const team = new Set(["equipa"]);
  const ids = (choice: ReturnType<typeof projectChoice>) =>
    choice.projects === "all" ? "all" : [...choice.projects].sort();

  it("admin: all, and may leave it without a project", () => {
    expect(projectChoice(admin, "none", new Set())).toEqual({ projects: "all", none: true });
  });

  it("user who was present: only their team's", () => {
    const choice = projectChoice(user, "present", team);
    expect(ids(choice)).toEqual(["equipa"]);
    expect(choice.none).toBe(true);
  });

  it("PM who was present: the ones they manage and their team's", () => {
    const choice = projectChoice(pm, "present", team);
    expect(ids(choice)).toEqual(["aurora", "equipa"]);
    expect(choice.none).toBe(true);
  });

  it('PM who was not present: only the ones they manage, and never "no project"', () => {
    for (const relation of ["none", "shared"] as const) {
      const choice = projectChoice(pm, relation, team);
      expect(ids(choice)).toEqual(["aurora"]);
      expect(choice.none).toBe(false);
    }
  });

  it("someone no longer PM does not keep the projects they managed", () => {
    expect(ids(projectChoice(subject("USER", ["aurora"]), "present", team))).toEqual(["equipa"]);
  });

  it("developer and anyone it was only shared with: none", () => {
    expect(projectChoice(developer, "present", team)).toEqual({ projects: new Set(), none: false });
    expect(projectChoice(user, "shared", team)).toEqual({ projects: new Set(), none: false });
  });
});

describe("Admin and platform", () => {
  it("Admin is for admins only", () => {
    expect(can(admin, "management.access")).toBe(true);
    expect(can(pm, "management.access")).toBe(false);
    expect(can(user, "management.access")).toBe(false);
  });

  it("the developer only has the companies panel: no meetings, tasks or Admin", () => {
    expect(can(developer, "platform.companies")).toBe(true);
    expect(can(developer, "meeting.view", { meeting: "present" })).toBe(false);
    expect(can(developer, "task.create")).toBe(false);
    expect(can(developer, "management.access")).toBe(false);
    expect(can(admin, "platform.companies")).toBe(false);
  });

  it("everyone in the company can send the bot", () => {
    expect([admin, pm, user].every((s) => can(s, "bot.send"))).toBe(true);
    expect(can(developer, "bot.send")).toBe(false);
  });
});

it("assertCan throws PermissionError without permission", () => {
  expect(() => assertCan(user, "management.access")).toThrow(PermissionError);
  expect(() => assertCan(admin, "management.access")).not.toThrow();
});
