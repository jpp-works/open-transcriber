import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { EMAIL_DOMAIN } from "@/prisma/seed/example-company";
import { writeSeed } from "@/prisma/seed/write";
import { resetTestDb, testDb } from "@/tests/integration/db";
import { deleteCompanyOperations } from "@/server/jobs/delete-company";
import { recogniseParticipants } from "./recognise";

// Recognising colleagues among the participants.

let companyId: string;
let otherId: string;
const memberOf = async (name: string, company = companyId) =>
  (
    await testDb.member.findFirstOrThrow({
      where: { companyId: company, user: { email: { startsWith: `${name}@` } } },
    })
  ).id;
const recognise = (
  participants: { name: string; email?: string }[],
  manual?: Map<string, string>,
) =>
  recogniseParticipants(
    testDb,
    companyId,
    participants.map((p) => ({ name: p.name, email: p.email ?? null })),
    manual,
  );

beforeAll(async () => {
  await resetTestDb();
  ({ exampleId: companyId, otherId } = await writeSeed(
    testDb,
    { regular: "x", temporary: "y" },
    "developer@transcriber.test",
  ));
}, 120_000);

beforeEach(async () => {
  await testDb.participantAlias.deleteMany({});
});

afterAll(async () => {
  await testDb.$disconnect();
});

describe("recognising colleagues", () => {
  it("by email, when it comes", async () => {
    const [marta] = await recognise([{ name: "Alguém", email: `marta.silva@${EMAIL_DOMAIN}` }]);
    expect(marta).toEqual({
      memberId: await memberOf("marta.silva"),
      matchedBy: "EMAIL",
      aliasId: null,
    });
  });

  it("without an email, by full name, also in the Teams format and without accents", async () => {
    const result = await recognise([{ name: "Silva, Marta" }, { name: "TIAGO MOREIRA" }]);
    expect(result.map((r) => r.memberId)).toEqual([
      await memberOf("marta.silva"),
      await memberOf("tiago.moreira"),
    ]);
    expect(result.every((r) => r.matchedBy === "NAME")).toBe(true);
  });

  it("an invited person counts; a deactivated colleague does not", async () => {
    const [ines, luis] = await recognise([{ name: "Ines Carvalho" }, { name: "Luís Pires" }]);
    expect(ines!.memberId).toBe(await memberOf("ines.carvalho"));
    expect(luis).toEqual({ memberId: null, matchedBy: null, aliasId: null });
  });

  it("two colleagues with the same name: neither is recognised", async () => {
    const tiago = await testDb.member.findFirstOrThrow({
      where: { id: await memberOf("tiago.moreira") },
      include: { user: true },
    });
    const sofia = await testDb.member.findFirstOrThrow({
      where: { id: await memberOf("sofia.rocha") },
      include: { user: true },
    });
    await testDb.user.update({ where: { id: sofia.userId }, data: { name: tiago.user.name } });
    try {
      const [result] = await recognise([{ name: "Tiago Moreira" }]);
      expect(result!.memberId).toBeNull();
    } finally {
      await testDb.user.update({ where: { id: sofia.userId }, data: { name: sofia.user.name } });
    }
  });

  it("an external person with an email is never recognised by name", async () => {
    const [result] = await recognise([{ name: "Marta Silva", email: "marta@outra.test" }]);
    expect(result!.memberId).toBeNull();
  });

  it('full name only: "Marta" alone does not match Marta Silva', async () => {
    const [result] = await recognise([{ name: "Marta" }]);
    expect(result!.memberId).toBeNull();
  });

  it("a colleague's name beats the stored link (nobody gets their meetings)", async () => {
    const joana = await memberOf("joana.faria");
    const alias = await testDb.participantAlias.create({
      data: { companyId, name: "marta silva", displayName: "Marta Silva", memberId: joana },
    });
    expect((await recognise([{ name: "Marta Silva" }]))[0]).toEqual({
      memberId: await memberOf("marta.silva"),
      matchedBy: "NAME",
      aliasId: null,
    });
    await testDb.participantAlias.update({
      where: { id: alias.id },
      data: { removedAt: new Date() },
    });
  });

  it("a name that belongs to no colleague uses the stored link; a removed one, or a deactivated person's, does not count", async () => {
    const joana = await memberOf("joana.faria");
    const alias = await testDb.participantAlias.create({
      data: { companyId, name: "jf portatil", displayName: "JF portátil", memberId: joana },
    });
    expect((await recognise([{ name: "JF Portátil" }]))[0]).toEqual({
      memberId: joana,
      matchedBy: "ALIAS",
      aliasId: alias.id,
    });
    await testDb.participantAlias.update({
      where: { id: alias.id },
      data: { removedAt: new Date() },
    });
    expect((await recognise([{ name: "JF Portátil" }]))[0]!.memberId).toBeNull();

    await testDb.participantAlias.create({
      data: { companyId, name: "ze", displayName: "Zé", memberId: await memberOf("luis.pires") },
    });
    expect((await recognise([{ name: "Zé" }]))[0]!.memberId).toBeNull();
  });

  it('"this name is not this colleague" stops recognition by name', async () => {
    const marta = await memberOf("marta.silva");
    const no = await testDb.participantAlias.create({
      data: {
        companyId,
        name: "marta silva",
        displayName: "Marta Silva",
        memberId: marta,
        rejected: true,
      },
    });
    expect((await recognise([{ name: "Marta Silva" }]))[0]!.memberId).toBeNull();
    await testDb.participantAlias.update({ where: { id: no.id }, data: { removedAt: new Date() } });
    expect((await recognise([{ name: "Marta Silva" }]))[0]!.memberId).toBe(marta);
  });

  it("a link made by hand in this meeting stays", async () => {
    const rui = await memberOf("rui.almeida");
    const [result] = await recognise([{ name: "Marta Silva" }], new Map([["Marta Silva", rui]]));
    expect(result).toEqual({ memberId: rui, matchedBy: "MANUAL", aliasId: null });
  });

  it("never recognises people from another company", async () => {
    const other = await testDb.member.findFirstOrThrow({
      where: { companyId: otherId },
      include: { user: true },
    });
    const [byName, byEmail] = await recognise([
      { name: other.user.name },
      { name: "x", email: other.user.email },
    ]);
    expect(byName!.memberId).toBeNull();
    expect(byEmail!.memberId).toBeNull();
  });

  it("closing the company deletes the stored links", async () => {
    const memberId = await memberOf("joana.faria", otherId).catch(
      async () => (await testDb.member.findFirstOrThrow({ where: { companyId: otherId } })).id,
    );
    await testDb.participantAlias.create({
      data: { companyId: otherId, name: "alguem", displayName: "Alguém", memberId },
    });
    await testDb.$transaction(await deleteCompanyOperations(testDb, otherId));
    expect(await testDb.participantAlias.count({ where: { companyId: otherId } })).toBe(0);
  });
});
