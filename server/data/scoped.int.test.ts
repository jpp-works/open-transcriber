import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { resetTestDb, testDb } from "@/tests/integration/db";
import { scopeToCompany, TenantScopeError } from "./scoped";

// Two companies with the same shape: two people, one project with PM and team, one notification.
async function seedCompany(key: "a" | "b") {
  const company = await testDb.company.create({ data: { name: `Empresa ${key}` } });
  const [pmUser, teamUser] = await Promise.all(
    ["pm", "team"].map((who) =>
      testDb.user.create({
        data: {
          id: `${who}-${key}`,
          name: `Pessoa ${who} ${key}`,
          email: `${who}.${key}@exemplo.test`,
        },
      }),
    ),
  );
  const pm = await testDb.member.create({
    data: {
      companyId: company.id,
      userId: pmUser!.id,
      jobTitle: "Gestora de projeto",
      access: "PM",
    },
  });
  const member = await testDb.member.create({
    data: { companyId: company.id, userId: teamUser!.id, jobTitle: "Engenheira" },
  });
  const project = await testDb.project.create({
    data: { companyId: company.id, code: "2026-001", name: `Projeto ${key}` },
  });
  await testDb.projectManager.create({
    data: { companyId: company.id, projectId: project.id, memberId: pm.id },
  });
  await testDb.projectMember.create({
    data: { companyId: company.id, projectId: project.id, memberId: member.id },
  });
  const notification = await testDb.notification.create({
    data: {
      companyId: company.id,
      recipientId: member.id,
      type: "TASK_ASSIGNED",
      entityType: "Task",
      entityId: "t1",
      data: { by: pm.id },
    },
  });
  return { company, pm, member, project, notification };
}

let a: Awaited<ReturnType<typeof seedCompany>>;
let b: Awaited<ReturnType<typeof seedCompany>>;

beforeEach(async () => {
  await resetTestDb();
  a = await seedCompany("a");
  b = await seedCompany("b");
});

afterAll(async () => {
  await testDb.$disconnect();
});

describe("company-scoped client", () => {
  it("reads only its company's records", async () => {
    const db = scopeToCompany(testDb, a.company.id);
    expect((await db.project.findMany()).map((p) => p.id)).toEqual([a.project.id]);
    expect(await db.member.count()).toBe(2);
    expect(await db.projectMember.count()).toBe(1);
    expect((await db.notification.findMany()).map((n) => n.id)).toEqual([a.notification.id]);
  });

  it("does not find another company's record, even by id", async () => {
    const db = scopeToCompany(testDb, a.company.id);
    expect(await db.project.findUnique({ where: { id: b.project.id } })).toBeNull();
    expect(await db.member.findFirst({ where: { id: b.member.id } })).toBeNull();
    expect(await db.notification.findFirst({ where: { id: b.notification.id } })).toBeNull();
  });

  it("rejects explicitly asking for another company", async () => {
    const db = scopeToCompany(testDb, a.company.id);
    await expect(db.project.findMany({ where: { companyId: b.company.id } })).rejects.toThrow(
      TenantScopeError,
    );
  });

  it("does not change or delete another company's records", async () => {
    const db = scopeToCompany(testDb, a.company.id);
    const updated = await db.project.updateMany({
      where: { id: b.project.id },
      data: { name: "Roubado" },
    });
    expect(updated.count).toBe(0);
    await expect(
      db.project.update({ where: { id: b.project.id }, data: { name: "Roubado" } }),
    ).rejects.toThrow();
    const removed = await db.projectMember.deleteMany({ where: { projectId: b.project.id } });
    expect(removed.count).toBe(0);
    const untouched = await testDb.project.findUniqueOrThrow({ where: { id: b.project.id } });
    expect(untouched.name).toBe("Projeto b");
  });

  it("always creates in the session's company", async () => {
    const db = scopeToCompany(testDb, a.company.id);
    const project = await db.project.create({ data: { code: "2026-002", name: "Novo" } as never });
    expect(project.companyId).toBe(a.company.id);
  });

  it("rejects creating for another company", async () => {
    const db = scopeToCompany(testDb, a.company.id);
    await expect(
      db.project.create({ data: { code: "X", name: "X", companyId: b.company.id } }),
    ).rejects.toThrow(TenantScopeError);
    await expect(
      db.project.create({
        data: { code: "X", name: "X", company: { connect: { id: b.company.id } } },
      }),
    ).rejects.toThrow(TenantScopeError);
  });

  it("does not let a record change company", async () => {
    const db = scopeToCompany(testDb, a.company.id);
    await expect(
      db.project.update({ where: { id: a.project.id }, data: { companyId: b.company.id } }),
    ).rejects.toThrow(TenantScopeError);
  });

  it("the company itself: only the session's", async () => {
    const db = scopeToCompany(testDb, a.company.id);
    expect((await db.company.findFirst())?.id).toBe(a.company.id);
    expect(await db.company.findUnique({ where: { id: b.company.id } })).toBeNull();
    await expect(db.company.findMany()).rejects.toThrow(TenantScopeError);
  });

  it("authentication tables stay out of the scoped client", async () => {
    const db = scopeToCompany(testDb, a.company.id);
    await expect(db.user.findMany()).rejects.toThrow(TenantScopeError);
    await expect(db.session.findMany()).rejects.toThrow(TenantScopeError);
  });

  it("nested write to another company: the database rejects it", async () => {
    const db = scopeToCompany(testDb, a.company.id);
    // Putting company B's person on the team of company A's project.
    await expect(
      db.projectMember.create({
        data: { projectId: a.project.id, memberId: b.pm.id } as never,
      }),
    ).rejects.toThrow(/foreign key|Foreign key/);
  });

  it("without a company there is no client", () => {
    expect(() => scopeToCompany(testDb, "")).toThrow(TenantScopeError);
  });
});

describe("database rules", () => {
  it("in a project each person is either PM or on the team, never both", async () => {
    // The PM cannot join the team…
    await expect(
      testDb.projectMember.create({
        data: { companyId: a.company.id, projectId: a.project.id, memberId: a.pm.id },
      }),
    ).rejects.toThrow(/is already PM of project/);
    // …and someone on the team cannot become PM without leaving it first.
    await expect(
      testDb.projectManager.create({
        data: { companyId: a.company.id, projectId: a.project.id, memberId: a.member.id },
      }),
    ).rejects.toThrow(/is already in the team of project/);
  });

  it("a project may have no PM", async () => {
    const project = await testDb.project.create({
      data: { companyId: a.company.id, code: "2026-009", name: "Migração do ERP" },
    });
    expect(await testDb.projectManager.count({ where: { projectId: project.id } })).toBe(0);
  });

  it("the project code is unique in the company, but can repeat in another", async () => {
    await expect(
      testDb.project.create({ data: { companyId: a.company.id, code: "2026-001", name: "Outro" } }),
    ).rejects.toThrow(/Unique constraint|unique/i);
    // Both test companies already have 2026-001.
    expect(await testDb.project.count({ where: { code: "2026-001" } })).toBe(2);
  });

  it("names and codes cannot be only spaces", async () => {
    await expect(testDb.company.create({ data: { name: "   " } })).rejects.toThrow(
      /Company_name_check/,
    );
    await expect(
      testDb.project.create({ data: { companyId: a.company.id, code: " ", name: "X" } }),
    ).rejects.toThrow(/Project_code_check/);
    await expect(
      testDb.project.create({ data: { companyId: a.company.id, code: "Y", name: "" } }),
    ).rejects.toThrow(/Project_name_check/);
  });

  it("only pt and en as language", async () => {
    await expect(
      testDb.company.create({ data: { name: "Empresa c", defaultLocale: "fr" } }),
    ).rejects.toThrow(/Company_defaultLocale_check/);
    await expect(
      testDb.user.create({
        data: { id: "u-fr", name: "X", email: "x@exemplo.test", locale: "fr" },
      }),
    ).rejects.toThrow(/User_locale_check/);
  });

  it("emails always in lower case", async () => {
    await expect(
      testDb.user.create({ data: { id: "u-up", name: "X", email: "Rui@Exemplo.test" } }),
    ).rejects.toThrow(/User_email_lower_check/);
  });

  it("nothing is deleted in cascade: a person with projects does not disappear", async () => {
    await expect(testDb.member.delete({ where: { id: a.member.id } })).rejects.toThrow();
  });
});
