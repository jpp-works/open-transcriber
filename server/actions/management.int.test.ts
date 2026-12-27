import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { EMAIL_DOMAIN, OTHER_COMPANY } from "@/prisma/seed/example-company";
import { writeSeed } from "@/prisma/seed/write";
import { resetTestDb, testDb } from "@/tests/integration/db";

// Admin › Users and Projects: admin only, always within their company, with the safeguards.

const mocks = vi.hoisted(() => ({
  ctx: null as unknown,
  sent: [] as { kind: string; to: string; subject: string; text: string }[],
}));
vi.mock("@/server/auth/session", () => ({
  getCtx: async () => mocks.ctx,
  getActionCtx: async () => mocks.ctx,
}));
vi.mock("@/server/email/send", () => ({
  sendEmail: async (email: { kind: string; to: string; subject: string; text: string }) => {
    mocks.sent.push(email);
  },
}));
vi.mock("@/server/auth/better-auth", () => ({
  AUTH_ERRORS: {},
  auth: { $context: Promise.resolve({ password: { hash: async (p: string) => `hash:${p}` } }) },
}));
vi.mock("@/i18n/navigation", () => ({
  getPathname: ({ href, locale }: { href: string; locale: string }) => `/${locale}${href}`,
}));
vi.mock("@/server/data/db", async () => {
  const { testDb } = await import("@/tests/integration/db");
  const { scopeToCompany } = await import("@/server/data/scoped");
  return { prisma: testDb, forCompany: (id: string) => scopeToCompany(testDb, id) };
});

const members = await import("./members");
const projects = await import("./projects");

const at = (name: string) => `${name}@${EMAIL_DOMAIN}`;
let companyId: string;
let otherId: string;
const id = new Map<string, string>();
const projectId = new Map<string, string>();

/** Session of someone in the example company (Rui, admin, by default). */
function as(key = "rui.almeida", access = "ADMIN") {
  mocks.ctx = {
    kind: "member",
    role: access,
    memberId: id.get(key),
    userId: `user-${key}`,
    companyId,
    companyName: "Empresa Exemplo, Lda.",
    name: "Rui Almeida",
    managedProjectIds: new Set(),
  };
}

const memberOf = (key: string) =>
  testDb.member.findUniqueOrThrow({ where: { id: id.get(key) }, include: { user: true } });

const save = (key: string, change: Record<string, unknown> = {}) =>
  memberOf(key).then(async (m) => {
    const team = await testDb.projectMember.findMany({ where: { memberId: m.id } });
    return members.saveMemberAction({
      id: m.id,
      name: m.user.name,
      email: m.user.email,
      jobTitle: m.jobTitle,
      access: m.access,
      projectIds: team.map((t) => t.projectId),
      active: m.status !== "INACTIVE",
      ...change,
    });
  });

beforeAll(async () => {
  await resetTestDb();
  ({ exampleId: companyId, otherId } = await writeSeed(
    testDb,
    { regular: "x", temporary: "y" },
    "developer@transcriber.test",
  ));
  for (const m of await testDb.member.findMany({ include: { user: true } })) {
    id.set(m.user.email.split("@")[0]!, m.id);
  }
  for (const p of await testDb.project.findMany()) projectId.set(p.code, p.id);
}, 120_000);

beforeEach(() => {
  as();
  mocks.sent = [];
});

afterAll(async () => {
  await testDb.$disconnect();
});

describe("users", () => {
  it("new user: invited, with the chosen team and the invitation in the company's language", async () => {
    const result = await members.saveMemberAction({
      name: "Bruno Lima",
      email: " Bruno.Lima@Empresa-Exemplo.TEST ",
      jobTitle: "",
      access: "USER",
      projectIds: [projectId.get("2026-021")],
      active: true,
    });
    expect(result).toMatchObject({ ok: true });
    const bruno = await testDb.member.findUniqueOrThrow({
      where: { id: (result as { id: string }).id },
      include: { user: true, projects: true },
    });
    expect(bruno).toMatchObject({
      companyId,
      status: "INVITED",
      access: "USER",
      user: { email: "bruno.lima@empresa-exemplo.test", mustChangePassword: true, locale: "pt" },
    });
    expect(bruno.projects.map((p) => p.projectId)).toEqual([projectId.get("2026-021")]);
    expect(mocks.sent).toHaveLength(1);
    expect(mocks.sent[0]).toMatchObject({
      kind: "invitation",
      to: "bruno.lima@empresa-exemplo.test",
      subject: "Convite para o transcriber · Empresa Exemplo, Lda.",
    });
    id.set("bruno.lima", bruno.id);
  });

  it("the email is unique across the whole platform", async () => {
    const other = `${OTHER_COMPANY.admin.email}@${OTHER_COMPANY.domain}`;
    expect(
      await members.saveMemberAction({
        name: "X",
        email: other,
        jobTitle: "",
        access: "USER",
        projectIds: [],
        active: true,
      }),
    ).toEqual({ ok: false, error: "emailTaken" });
    expect(await save("joana.faria", { email: at("marta.silva") })).toEqual({
      ok: false,
      error: "emailTaken",
    });
  });

  it("edit: name, job title, access and team; recorded in the activity log", async () => {
    expect(
      await save("joana.faria", {
        name: "Joana Faria Santos",
        jobTitle: "Engenheira de estruturas",
        projectIds: [projectId.get("2026-009")],
      }),
    ).toMatchObject({ ok: true });
    const joana = await memberOf("joana.faria");
    expect(joana).toMatchObject({
      jobTitle: "Engenheira de estruturas",
      user: { name: "Joana Faria Santos" },
    });
    const teams = await testDb.projectMember.findMany({ where: { memberId: joana.id } });
    expect(teams.map((t) => t.projectId)).toEqual([projectId.get("2026-009")]);
    const log = await testDb.auditLog.findFirstOrThrow({
      where: { entityId: joana.id, action: "member.updated" },
      orderBy: { at: "desc" },
    });
    expect(log.after).toMatchObject({ name: "Joana Faria Santos" });
  });

  it("projects where they are PM do not enter the team, even if ticked", async () => {
    const aurora = projectId.get("2026-014")!;
    expect(await save("marta.silva", { projectIds: [aurora] })).toMatchObject({ ok: true });
    expect(await testDb.projectMember.count({ where: { memberId: id.get("marta.silva") } })).toBe(
      0,
    );
    expect(
      await testDb.projectManager.count({
        where: { memberId: id.get("marta.silva"), projectId: aurora },
      }),
    ).toBe(1);
  });

  it("safeguards: PM with projects, oneself and the last admin", async () => {
    expect(await save("marta.silva", { access: "USER" })).toEqual({ ok: false, error: "stillPm" });
    expect(await save("rui.almeida", { active: false })).toEqual({ ok: false, error: "self" });
    as("sofia.rocha", "ADMIN");
    expect(await save("rui.almeida", { access: "PM" })).toEqual({ ok: false, error: "lastAdmin" });
  });

  it("deactivating ends the sessions; activating again restores the previous state", async () => {
    const tiago = await memberOf("tiago.moreira");
    await testDb.session.create({
      data: {
        id: "s-tiago",
        token: "t-tiago",
        userId: tiago.userId,
        expiresAt: new Date("2030-01-01"),
      },
    });
    expect(await save("tiago.moreira", { active: false })).toMatchObject({ ok: true });
    expect((await memberOf("tiago.moreira")).status).toBe("INACTIVE");
    expect(await testDb.session.count({ where: { userId: tiago.userId } })).toBe(0);
    expect(await save("tiago.moreira", { active: true })).toMatchObject({ ok: true });
    expect((await memberOf("tiago.moreira")).status).toBe("ACTIVE");
    // Inês never signed in: on reactivation she goes back to "Invitation sent".
    await save("ines.carvalho", { active: false });
    await save("ines.carvalho", { active: true });
    expect((await memberOf("ines.carvalho")).status).toBe("INVITED");
  });

  it("resend invitation: only to those who have not signed in yet", async () => {
    expect(await members.resendInviteAction({ id: id.get("ines.carvalho") })).toMatchObject({
      ok: true,
    });
    expect(mocks.sent[0]).toMatchObject({ kind: "invitation", to: at("ines.carvalho") });
    const account = await testDb.account.findFirstOrThrow({
      where: { userId: (await memberOf("ines.carvalho")).userId },
    });
    expect(account.password).toMatch(/^hash:/);
    expect(await members.resendInviteAction({ id: id.get("joana.faria") })).toEqual({
      ok: false,
      error: "notInvited",
    });
  });
});

describe("projects", () => {
  it("create with a unique code; the same code in another company does not count", async () => {
    expect(
      await projects.createProjectAction({ code: "2026-014", name: "Repetido", client: "" }),
    ).toEqual({ ok: false, error: "codeTaken" });
    // The other company has OE-001; it can be used here.
    const created = await projects.createProjectAction({
      code: "OE-001",
      name: "Novo",
      client: "",
    });
    expect(created).toMatchObject({ ok: true });
    const project = await testDb.project.findUniqueOrThrow({
      where: { id: (created as { id: string }).id },
    });
    expect(project).toMatchObject({ companyId, code: "OE-001", client: null });
    projectId.set("OE-001", project.id);
  });

  it("edit code, name and client", async () => {
    const pid = projectId.get("OE-001")!;
    expect(
      await projects.updateProjectAction({ id: pid, code: "2026-021", name: "Novo", client: "" }),
    ).toEqual({ ok: false, error: "codeTaken" });
    expect(
      await projects.updateProjectAction({
        id: pid,
        code: "2026-030",
        name: "Portal interno",
        client: "Cliente Este",
      }),
    ).toMatchObject({ ok: true });
    projectId.set("2026-030", pid);
    expect(await testDb.project.findUniqueOrThrow({ where: { id: pid } })).toMatchObject({
      code: "2026-030",
      name: "Portal interno",
      client: "Cliente Este",
    });
  });

  it("PMs and team: save, switch role and the rules", async () => {
    const pid = projectId.get("2026-030")!;
    expect(
      await projects.saveProjectTeamAction({
        projectId: pid,
        pmIds: [id.get("sofia.rocha")],
        memberIds: [id.get("joana.faria"), id.get("tiago.moreira")],
      }),
    ).toMatchObject({ ok: true });
    // Moves Sofia from PM to the team, and Joana from the team to… a user cannot be PM.
    expect(
      await projects.saveProjectTeamAction({
        projectId: pid,
        pmIds: [id.get("joana.faria")],
        memberIds: [],
      }),
    ).toEqual({ ok: false, error: "pmNotAllowed" });
    expect(
      await projects.saveProjectTeamAction({
        projectId: pid,
        pmIds: [id.get("rui.almeida")],
        memberIds: [id.get("sofia.rocha"), id.get("joana.faria")],
      }),
    ).toMatchObject({ ok: true });
    expect(
      await testDb.projectManager.findMany({
        where: { projectId: pid },
        select: { memberId: true },
      }),
    ).toEqual([{ memberId: id.get("rui.almeida") }]);
    expect(await testDb.projectMember.count({ where: { projectId: pid } })).toBe(2);
    // The same person in both roles is rejected before reaching the database.
    expect(
      await projects.saveProjectTeamAction({
        projectId: pid,
        pmIds: [id.get("rui.almeida")],
        memberIds: [id.get("rui.almeida")],
      }),
    ).toEqual({ ok: false, error: "pmAndMember" });
  });

  it("people and projects from another company are not accepted", async () => {
    const paulo = (await testDb.member.findFirstOrThrow({ where: { companyId: otherId } })).id;
    expect(
      await projects.saveProjectTeamAction({
        projectId: projectId.get("2026-030"),
        pmIds: [],
        memberIds: [paulo],
      }),
    ).toEqual({ ok: false, error: "notFound" });
    const otherProject = (await testDb.project.findFirstOrThrow({ where: { companyId: otherId } }))
      .id;
    expect(
      await projects.updateProjectAction({ id: otherProject, code: "X", name: "X", client: "" }),
    ).toEqual({ ok: false, error: "notFound" });
    expect(await save("joana.faria", { projectIds: [otherProject] })).toMatchObject({ ok: true });
    expect(
      await testDb.projectMember.count({
        where: { memberId: id.get("joana.faria"), projectId: otherProject },
      }),
    ).toBe(0);
  });
});

describe("admin only", () => {
  it("PM and user cannot touch Admin", async () => {
    as("marta.silva", "PM");
    expect(await projects.createProjectAction({ code: "Z", name: "Z", client: "" })).toEqual({
      ok: false,
      error: "generic",
    });
    as("joana.faria", "USER");
    expect(await save("tiago.moreira", { name: "Outro" })).toEqual({ ok: false, error: "generic" });
    expect(await members.resendInviteAction({ id: id.get("ines.carvalho") })).toEqual({
      ok: false,
      error: "generic",
    });
  });
});
