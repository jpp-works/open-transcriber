import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { writeSeed } from "@/prisma/seed/write";
import type { MemberCtx } from "@/server/auth/context";
import { resetTestDb, testDb } from "@/tests/integration/db";
import { loadProjectSharing } from "./projects";
import { scopeToCompany } from "./scoped";

// The notice when choosing the project: who gets to see the meeting and what the project's
// auto-sharing may send.

let companyId: string;
let otherId: string;
const member = new Map<string, string>();
const project = new Map<string, string>();
const AURORA = "2026-014"; // The PM is Marta.

const NOTHING = { manager: false, colleagues: false, externals: false, transcript: false };

async function sharing(code = AURORA, key = "joana.faria", company = companyId) {
  const ctx = { companyId: company, memberId: member.get(key) } as unknown as MemberCtx;
  const id = project.get(code)!;
  return (await loadProjectSharing(scopeToCompany(testDb, company), ctx, [id]))[id];
}

const rule = (data: object) =>
  testDb.sharingRule.create({
    data: { companyId, kind: "PROJECT", projectId: project.get(AURORA)!, ...data },
  });
const marta = (data: object) =>
  testDb.member.update({ where: { id: member.get("marta.silva")! }, data });

beforeAll(async () => {
  await resetTestDb();
  ({ exampleId: companyId, otherId } = await writeSeed(
    testDb,
    { regular: "x", temporary: "y" },
    "d@x.test",
  ));
  for (const m of await testDb.member.findMany({ include: { user: true } })) {
    member.set(m.user.email.split("@")[0]!, m.id);
  }
  for (const p of await testDb.project.findMany({ where: { companyId } })) {
    project.set(p.code, p.id);
  }
}, 120_000);

beforeEach(async () => {
  await testDb.sharingRulePerson.deleteMany();
  await testDb.sharingRule.deleteMany();
});

afterAll(async () => {
  await testDb.$disconnect();
});

describe("the project's PM", () => {
  it("warns when there is a PM who is not the person themselves", async () => {
    expect(await sharing()).toEqual({ ...NOTHING, manager: true });
    expect(await sharing(AURORA, "marta.silva")).toEqual(NOTHING);
  });

  it("a PM who has not accepted the invitation yet counts; an admin and an inactive one do not", async () => {
    const before = await testDb.member.findUniqueOrThrow({
      where: { id: member.get("marta.silva")! },
      select: { access: true, status: true },
    });
    try {
      await marta({ status: "INVITED" });
      expect((await sharing())!.manager).toBe(true);
      await marta({ status: "INACTIVE" });
      expect((await sharing())!.manager).toBe(false);
      // They already saw every meeting.
      await marta({ status: "ACTIVE", access: "ADMIN" });
      expect((await sharing())!.manager).toBe(false);
    } finally {
      await marta(before);
    }
  });

  it("a project without a PM does not warn", async () => {
    const empty = await testDb.project.create({
      data: { companyId, code: "SEM-PM", name: "Sem PM" },
    });
    project.set("SEM-PM", empty.id);
    expect(await sharing("SEM-PM")).toEqual(NOTHING);
  });
});

describe("the project's auto-sharing", () => {
  it("with colleagues: the team or chosen people", async () => {
    const team = await rule({ team: true });
    expect(await sharing()).toMatchObject({ colleagues: true, externals: false });
    await testDb.sharingRule.delete({ where: { id: team.id } });
    const { id: ruleId } = await rule({});
    await testDb.sharingRulePerson.create({
      data: { companyId, ruleId, memberId: member.get("tiago.moreira")! },
    });
    expect(await sharing()).toMatchObject({ colleagues: true, externals: false });
  });

  it("by external email, and with the transcript; several rules add up", async () => {
    await rule({ externals: true });
    expect(await sharing()).toMatchObject({
      colleagues: false,
      externals: true,
      transcript: false,
    });
    await rule({ team: true, includeTranscript: true });
    expect(await sharing()).toMatchObject({ colleagues: true, externals: true, transcript: true });
  });

  it("do not count: rules turned off, another project's and the company's general ones", async () => {
    const all = { team: false, externals: true, includeTranscript: true };
    await rule({ ...all, enabled: false });
    await rule({ ...all, projectId: project.get("2026-021")! });
    await rule({ ...all, kind: "ALL", projectId: null });
    await rule({ ...all, kind: "EXTERNAL", projectId: null });
    expect(await sharing()).toEqual({ ...NOTHING, manager: true });
  });

  it("another company learns nothing about this project", async () => {
    await rule({ team: true, externals: true, includeTranscript: true });
    expect(await sharing(AURORA, "ninguem", otherId)).toEqual(NOTHING);
  });
});
