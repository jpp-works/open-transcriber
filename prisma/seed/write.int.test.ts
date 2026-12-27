import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resetTestDb, testDb } from "@/tests/integration/db";
import { EMAIL_DOMAIN, PEOPLE, PROJECTS } from "./example-company";
import { writeSeed } from "./write";

// Passwords arrive already hashed; here markers are enough to see which one ended up in each
// account.
const HASHES = { regular: "hash-normal", temporary: "hash-temporaria" };
let ids: Awaited<ReturnType<typeof writeSeed>>;

beforeAll(async () => {
  await resetTestDb();
  ids = await writeSeed(testDb, HASHES, "Developer@Transcriber.test");
});

afterAll(async () => {
  await testDb.$disconnect();
});

describe("development seed", () => {
  it("creates the example people and projects", async () => {
    const members = await testDb.member.findMany({
      where: { companyId: ids.exampleId },
      include: { user: true },
    });
    expect(members).toHaveLength(Object.keys(PEOPLE).length);
    expect(members.every((m) => m.user.email.endsWith(`@${EMAIL_DOMAIN}`))).toBe(true);
    expect(await testDb.project.count({ where: { companyId: ids.exampleId } })).toBe(
      PROJECTS.length,
    );
    const counts = await testDb.member.groupBy({
      by: ["access"],
      where: { companyId: ids.exampleId },
      _count: true,
    });
    expect(Object.fromEntries(counts.map((c) => [c.access, c._count]))).toEqual({
      ADMIN: 1,
      PM: 2,
      USER: 4,
    });
  });

  it("whoever is invited has the temporary password and must change it", async () => {
    const ines = await testDb.user.findUniqueOrThrow({
      where: { email: `ines.carvalho@${EMAIL_DOMAIN}` },
      include: { accounts: true, member: true },
    });
    expect(ines.member?.status).toBe("INVITED");
    expect(ines.mustChangePassword).toBe(true);
    expect(ines.accounts[0]?.password).toBe(HASHES.temporary);

    const marta = await testDb.user.findUniqueOrThrow({
      where: { email: `marta.silva@${EMAIL_DOMAIN}` },
      include: { accounts: true },
    });
    expect(marta.mustChangePassword).toBe(false);
    expect(marta.accounts[0]?.password).toBe(HASHES.regular);
  });

  it("the project without a PM stays without one, and the others get theirs", async () => {
    const projects = await testDb.project.findMany({
      where: { companyId: ids.exampleId },
      include: { managers: { include: { member: { include: { user: true } } } } },
      orderBy: { code: "asc" },
    });
    expect(projects.map((p) => [p.code, p.managers.map((m) => m.member.user.name)])).toEqual([
      ["2026-009", []],
      ["2026-014", ["Marta Silva"]],
      ["2026-021", ["Sofia Rocha"]],
    ]);
  });

  it("the developer account belongs to no company and its email is lower-cased", async () => {
    const developer = await testDb.user.findUniqueOrThrow({
      where: { email: "developer@transcriber.test" },
      include: { member: true },
    });
    expect(developer.isDeveloper).toBe(true);
    expect(developer.member).toBeNull();
  });

  it("the second company shares no people or projects with the first", async () => {
    expect(await testDb.member.count({ where: { companyId: ids.otherId } })).toBe(1);
    expect(await testDb.project.count({ where: { companyId: ids.otherId } })).toBe(1);
  });
});
