import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { EMAIL_DOMAIN } from "@/prisma/seed/example-company";
import { writeSeed } from "@/prisma/seed/write";
import { resetTestDb, testDb } from "@/tests/integration/db";

// Linking participants without an email to colleagues.

const mocks = vi.hoisted(() => ({ ctx: null as unknown }));
vi.mock("@/server/auth/session", () => ({
  getCtx: async () => mocks.ctx,
  getActionCtx: async () => mocks.ctx,
}));
vi.mock("@/server/data/db", async () => {
  const { testDb } = await import("@/tests/integration/db");
  const { scopeToCompany } = await import("@/server/data/scoped");
  return { prisma: testDb, forCompany: (id: string) => scopeToCompany(testDb, id) };
});

const { associateParticipantAction, dissociateParticipantAction, removeAliasAction } =
  await import("./participants");
const { meetingAccess } = await import("@/server/meetings/access");
const { scopeToCompany } = await import("@/server/data/scoped");
const { recogniseParticipants } = await import("@/server/meetings/recognise");
const { loadMembers } = await import("@/server/data/management");

let companyId: string;
let otherId: string;
const member = new Map<string, string>();

function as(key: string, role: "USER" | "PM" | "ADMIN" = "USER", company = companyId) {
  mocks.ctx = {
    kind: "member",
    role,
    memberId: member.get(key),
    userId: `user-${key}`,
    companyId: company,
    companyName: "Empresa",
    companyTimeZone: "Europe/Lisbon",
    name: key,
    email: `${key}@${EMAIL_DOMAIN}`,
    locale: "pt",
    managedProjectIds: new Set(),
    mustChangePassword: false,
  };
  return mocks.ctx as never;
}

/**
 * A meeting Joana sent the assistant to, with a Teams participant without an email: "Pires, Zé".
 */
async function meeting() {
  const meetingId = (
    await testDb.meeting.create({
      data: {
        id: randomUUID(),
        companyId,
        title: "Reunião Teams",
        platform: "TEAMS",
        meetingUrl: `https://teams.microsoft.com/l/meetup-join/${randomUUID()}`,
        sentById: member.get("joana.faria")!,
        status: "READY",
      },
    })
  ).id;
  const unknown = await testDb.meetingParticipant.create({
    data: { companyId, meetingId, name: "Pires, Zé" },
  });
  const external = await testDb.meetingParticipant.create({
    data: { companyId, meetingId, name: "Externo", email: "externo@outra.test" },
  });
  return { meetingId, unknown: unknown.id, external: external.id };
}

const sees = async (key: string, meetingId: string) =>
  !!(await meetingAccess(scopeToCompany(testDb, companyId), as(key), meetingId));

beforeAll(async () => {
  await resetTestDb();
  ({ exampleId: companyId, otherId } = await writeSeed(
    testDb,
    { regular: "x", temporary: "y" },
    "d@x.test",
  ));
  for (const m of await testDb.member.findMany({ where: { companyId }, include: { user: true } })) {
    member.set(m.user.email.split("@")[0]!, m.id);
  }
}, 120_000);

beforeEach(async () => {
  await testDb.participantAlias.updateMany({ data: { removedAt: new Date() } });
});

afterAll(async () => {
  await testDb.$disconnect();
});

describe("linking in the meeting", () => {
  it("whoever can edit links; the person can now see the meeting; it is stored and logged", async () => {
    const { meetingId, unknown } = await meeting();
    expect(await sees("tiago.moreira", meetingId)).toBe(false);

    as("joana.faria");
    expect(
      await associateParticipantAction({
        meetingId,
        participantId: unknown,
        memberId: member.get("tiago.moreira"),
      }),
    ).toEqual({ ok: true });

    expect(await sees("tiago.moreira", meetingId)).toBe(true);
    const participant = await testDb.meetingParticipant.findUniqueOrThrow({
      where: { id: unknown },
    });
    expect(participant.matchedBy).toBe("MANUAL");
    const alias = await testDb.participantAlias.findFirstOrThrow({
      where: { companyId, name: "ze pires", removedAt: null },
    });
    expect(alias.memberId).toBe(member.get("tiago.moreira"));
    expect(
      await testDb.auditLog.count({
        where: { entityId: unknown, action: "participant.associated" },
      }),
    ).toBe(1);

    // In the next meeting, the same name comes already linked.
    const [next] = await recogniseParticipants(testDb, companyId, [
      { name: "Zé Pires", email: null },
    ]);
    expect(next).toMatchObject({ memberId: member.get("tiago.moreira"), matchedBy: "ALIAS" });
  });

  it("whoever cannot edit cannot link", async () => {
    const { meetingId, unknown } = await meeting();
    as("sofia.rocha");
    expect(
      await associateParticipantAction({
        meetingId,
        participantId: unknown,
        memberId: member.get("sofia.rocha"),
      }),
    ).toEqual({ ok: false, error: "notFound" });
  });

  it("an external person with an email cannot be linked", async () => {
    const { meetingId, external } = await meeting();
    as("joana.faria");
    expect(
      await associateParticipantAction({
        meetingId,
        participantId: external,
        memberId: member.get("tiago.moreira"),
      }),
    ).toEqual({ ok: false, error: "invalidState" });
  });

  it("cannot be linked to a deactivated colleague or to someone from another company", async () => {
    const { meetingId, unknown } = await meeting();
    as("joana.faria");
    const outsider = (await testDb.member.findFirstOrThrow({ where: { companyId: otherId } })).id;
    for (const memberId of [member.get("luis.pires"), outsider]) {
      expect(
        await associateParticipantAction({ meetingId, participantId: unknown, memberId }),
      ).toEqual({ ok: false, error: "notFound" });
    }
  });

  it("if the name already has another stored link, only this meeting changes", async () => {
    await testDb.participantAlias.create({
      data: {
        companyId,
        name: "ze pires",
        displayName: "Zé Pires",
        memberId: member.get("rui.almeida")!,
      },
    });
    const { meetingId, unknown } = await meeting();
    as("joana.faria");
    await associateParticipantAction({
      meetingId,
      participantId: unknown,
      memberId: member.get("tiago.moreira"),
    });
    const active = await testDb.participantAlias.findMany({
      where: { companyId, name: "ze pires", removedAt: null },
    });
    expect(active.map((a) => a.memberId)).toEqual([member.get("rui.almeida")]);
  });
});

describe("unlinking in the meeting", () => {
  it('the person no longer sees the meeting; the stored link goes and "this name is not this colleague" stays', async () => {
    const removedBefore = await testDb.participantAlias.count({
      where: { companyId, name: "ze pires", rejected: false, removedAt: { not: null } },
    });
    const { meetingId, unknown } = await meeting();
    as("joana.faria");
    await associateParticipantAction({
      meetingId,
      participantId: unknown,
      memberId: member.get("tiago.moreira"),
    });
    expect(await dissociateParticipantAction({ meetingId, participantId: unknown })).toEqual({
      ok: true,
    });
    expect(await sees("tiago.moreira", meetingId)).toBe(false);
    expect(
      await testDb.participantAlias.count({
        where: { companyId, name: "ze pires", rejected: false, removedAt: null },
      }),
    ).toBe(0);
    expect(
      await testDb.participantAlias.count({
        where: {
          companyId,
          name: "ze pires",
          memberId: member.get("tiago.moreira"),
          rejected: true,
          removedAt: null,
        },
      }),
    ).toBe(1);
    // Nothing is deleted: the removed link stays stored.
    expect(
      await testDb.participantAlias.count({
        where: { companyId, name: "ze pires", rejected: false, removedAt: { not: null } },
      }),
    ).toBe(removedBefore + 1);
  });

  it("a colleague recognised by email cannot be unlinked", async () => {
    const { meetingId } = await meeting();
    const byEmail = await testDb.meetingParticipant.create({
      data: {
        companyId,
        meetingId,
        name: "Marta Silva",
        email: `marta.silva@${EMAIL_DOMAIN}`,
        memberId: member.get("marta.silva"),
        matchedBy: "EMAIL",
      },
    });
    as("joana.faria");
    expect(await dissociateParticipantAction({ meetingId, participantId: byEmail.id })).toEqual({
      ok: false,
      error: "invalidState",
    });
  });
});

describe("Admin: remove a stored link", () => {
  it("Admin only; the meetings where it linked the person stop counting them; those made by hand stay", async () => {
    const alias = await testDb.participantAlias.create({
      data: {
        companyId,
        name: "ze pires",
        displayName: "Zé Pires",
        memberId: member.get("tiago.moreira")!,
      },
    });
    const viaAlias = await meeting();
    await testDb.meetingParticipant.update({
      where: { id: viaAlias.unknown },
      data: { memberId: member.get("tiago.moreira"), matchedBy: "ALIAS", aliasId: alias.id },
    });
    const byHand = await meeting();
    await testDb.meetingParticipant.update({
      where: { id: byHand.unknown },
      data: { memberId: member.get("tiago.moreira"), matchedBy: "MANUAL" },
    });

    as("marta.silva", "PM");
    expect(await removeAliasAction({ aliasId: alias.id })).toEqual({
      ok: false,
      error: "forbidden",
    });

    as("rui.almeida", "ADMIN");
    expect(await removeAliasAction({ aliasId: alias.id })).toEqual({ ok: true });
    expect(await sees("tiago.moreira", viaAlias.meetingId)).toBe(false);
    expect(await sees("tiago.moreira", byHand.meetingId)).toBe(true);
    expect(
      (await testDb.participantAlias.findUniqueOrThrow({ where: { id: alias.id } })).removedAt,
    ).not.toBeNull();
    expect(
      await testDb.auditLog.count({
        where: { entityId: alias.id, action: "participantAlias.removed" },
      }),
    ).toBe(1);
  });

  it("an Admin of another company cannot remove this one's links", async () => {
    const alias = await testDb.participantAlias.create({
      data: {
        companyId,
        name: "ze pires",
        displayName: "Zé Pires",
        memberId: member.get("tiago.moreira")!,
      },
    });
    as("rui.almeida", "ADMIN", otherId);
    expect(await removeAliasAction({ aliasId: alias.id })).toEqual({
      ok: false,
      error: "notFound",
    });
  });
});

describe("access rules when linking", () => {
  it("linking oneself only changes this meeting; the Admin stores the link", async () => {
    const first = await meeting();
    as("joana.faria");
    await associateParticipantAction({
      meetingId: first.meetingId,
      participantId: first.unknown,
      memberId: member.get("joana.faria"),
    });
    expect(
      await testDb.participantAlias.count({
        where: { companyId, name: "ze pires", rejected: false, removedAt: null },
      }),
    ).toBe(0);
    expect(
      (await testDb.meetingParticipant.findUniqueOrThrow({ where: { id: first.unknown } }))
        .memberId,
    ).toBe(member.get("joana.faria"));

    const second = await meeting();
    as("rui.almeida", "ADMIN");
    await associateParticipantAction({
      meetingId: second.meetingId,
      participantId: second.unknown,
      memberId: member.get("rui.almeida"),
    });
    expect(
      await testDb.participantAlias.count({
        where: {
          companyId,
          name: "ze pires",
          memberId: member.get("rui.almeida"),
          rejected: false,
          removedAt: null,
        },
      }),
    ).toBe(1);
  });

  it("unlinking someone recognised by name sticks: in the next meeting they are no longer recognised", async () => {
    const { meetingId } = await meeting();
    const byName = await testDb.meetingParticipant.create({
      data: {
        companyId,
        meetingId,
        name: "Moreira, Tiago",
        memberId: member.get("tiago.moreira"),
        matchedBy: "NAME",
      },
    });
    as("joana.faria");
    expect(await dissociateParticipantAction({ meetingId, participantId: byName.id })).toEqual({
      ok: true,
    });
    const [next] = await recogniseParticipants(testDb, companyId, [
      { name: "Tiago Moreira", email: null },
    ]);
    expect(next!.memberId).toBeNull();

    // Linking the same colleague by hand undoes the "not this colleague".
    const again = await meeting();
    const p = await testDb.meetingParticipant.create({
      data: { companyId, meetingId: again.meetingId, name: "Tiago Moreira" },
    });
    await associateParticipantAction({
      meetingId: again.meetingId,
      participantId: p.id,
      memberId: member.get("tiago.moreira"),
    });
    const [after] = await recogniseParticipants(testDb, companyId, [
      { name: "Tiago Moreira", email: null },
    ]);
    expect(after).toMatchObject({ memberId: member.get("tiago.moreira"), matchedBy: "NAME" });
  });

  it("unlinking in a meeting removes the access the link gave in the others, as in Admin", async () => {
    const alias = await testDb.participantAlias.create({
      data: {
        companyId,
        name: "ze pires",
        displayName: "Zé Pires",
        memberId: member.get("tiago.moreira")!,
      },
    });
    const other = await meeting();
    await testDb.meetingParticipant.update({
      where: { id: other.unknown },
      data: { memberId: member.get("tiago.moreira"), matchedBy: "ALIAS", aliasId: alias.id },
    });
    const here = await meeting();
    await testDb.meetingParticipant.update({
      where: { id: here.unknown },
      data: { memberId: member.get("tiago.moreira"), matchedBy: "ALIAS", aliasId: alias.id },
    });
    expect(await sees("tiago.moreira", other.meetingId)).toBe(true);
    as("joana.faria");
    await dissociateParticipantAction({ meetingId: here.meetingId, participantId: here.unknown });
    expect(await sees("tiago.moreira", other.meetingId)).toBe(false);
  });

  it("two links of the same name at the same time leave a single one stored", async () => {
    const a = await meeting();
    const b = await meeting();
    as("rui.almeida", "ADMIN");
    await Promise.all([
      associateParticipantAction({
        meetingId: a.meetingId,
        participantId: a.unknown,
        memberId: member.get("tiago.moreira"),
      }),
      associateParticipantAction({
        meetingId: b.meetingId,
        participantId: b.unknown,
        memberId: member.get("marta.silva"),
      }),
    ]);
    expect(
      await testDb.participantAlias.count({
        where: { companyId, name: "ze pires", rejected: false, removedAt: null },
      }),
    ).toBe(1);
  });

  it("unlinking the colleague of that name and linking another only changes that meeting (the name always wins)", async () => {
    const { meetingId } = await meeting();
    const byName = await testDb.meetingParticipant.create({
      data: {
        companyId,
        meetingId,
        name: "Marta Silva",
        memberId: member.get("marta.silva"),
        matchedBy: "NAME",
      },
    });
    as("joana.faria");
    await dissociateParticipantAction({ meetingId, participantId: byName.id });
    await associateParticipantAction({
      meetingId,
      participantId: byName.id,
      memberId: member.get("tiago.moreira"),
    });
    expect(await sees("tiago.moreira", meetingId)).toBe(true);
    expect(
      await testDb.participantAlias.count({
        where: { companyId, name: "marta silva", rejected: false, removedAt: null },
      }),
    ).toBe(0);
    const [next] = await recogniseParticipants(testDb, companyId, [
      { name: "Marta Silva", email: null },
    ]);
    expect(next!.memberId).not.toBe(member.get("tiago.moreira"));
  });

  it('linking oneself does not undo a "not this colleague" for the following meetings', async () => {
    const { meetingId } = await meeting();
    const byName = await testDb.meetingParticipant.create({
      data: {
        companyId,
        meetingId,
        name: "Joana Faria",
        memberId: member.get("joana.faria"),
        matchedBy: "NAME",
      },
    });
    as("joana.faria");
    await dissociateParticipantAction({ meetingId, participantId: byName.id });
    await associateParticipantAction({
      meetingId,
      participantId: byName.id,
      memberId: member.get("joana.faria"),
    });
    const [next] = await recogniseParticipants(testDb, companyId, [
      { name: "Joana Faria", email: null },
    ]);
    expect(next!.memberId).toBeNull();
  });

  it('the Admin sees and removes a "not this person" in Admin', async () => {
    const no = await testDb.participantAlias.create({
      data: {
        companyId,
        name: "rui almeida",
        displayName: "Rui Almeida",
        memberId: member.get("rui.almeida")!,
        rejected: true,
      },
    });
    const rows = await loadMembers(scopeToCompany(testDb, companyId));
    expect(rows.find((r) => r.id === member.get("rui.almeida"))!.aliases).toContainEqual({
      id: no.id,
      name: "Rui Almeida",
      rejected: true,
    });
    as("rui.almeida", "ADMIN");
    expect(await removeAliasAction({ aliasId: no.id })).toEqual({ ok: true });
    const [next] = await recogniseParticipants(testDb, companyId, [
      { name: "Rui Almeida", email: null },
    ]);
    expect(next!.memberId).toBe(member.get("rui.almeida"));
  });
});
