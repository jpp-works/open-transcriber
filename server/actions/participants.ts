"use server";

import {
  associateParticipantSchema,
  dissociateParticipantSchema,
  removeAliasSchema,
} from "@/lib/schemas/meeting";
import { nameKey } from "@/lib/format/names";
import { ctxCan, type MemberCtx } from "@/server/auth/context";
import { getActionCtx } from "@/server/auth/session";
import { audit } from "@/server/data/audit";
import { forCompany } from "@/server/data/db";
import { meetingAccess } from "@/server/meetings/access";

// Recognising colleagues without an email. In the meeting, whoever can edit it links a participant
// without an email to a colleague, or undoes a link made by name or by a stored link (those by
// email stay). Linking stores the link for the company if the name has none yet (if it has another,
// only this meeting changes: the company's is changed in Admin); linking oneself only changes this
// meeting, unless one is an Admin. Unlinking stores "this name is not this colleague" (which stops
// recognition by name) and removes the stored link from that name to that colleague, as in Admin:
// the meetings where it linked the person no longer count them as present. In Admin → Users, the
// Admin removes a stored link: the meetings where it linked the person no longer count them as
// present (those made by hand stay). Nothing is deleted: a removed link keeps its removedAt.
// Everything is logged.

export type ParticipantError = "invalidInput" | "notFound" | "forbidden" | "invalidState";
export type ParticipantResult = { ok: true } | { ok: false; error: ParticipantError };

async function memberCtx(): Promise<MemberCtx | null> {
  const ctx = await getActionCtx();
  return ctx?.kind === "member" ? ctx : null;
}

/** The participant of this meeting, if the person can edit it. */
async function editableParticipant(
  ctx: MemberCtx,
  meetingId: string,
  participantId: string,
): Promise<
  | { error: ParticipantError }
  | {
      error?: undefined;
      db: ReturnType<typeof forCompany>;
      participant: NonNullable<
        Awaited<ReturnType<ReturnType<typeof forCompany>["meetingParticipant"]["findFirst"]>>
      >;
    }
> {
  const db = forCompany(ctx.companyId);
  const access = await meetingAccess(db, ctx, meetingId);
  if (!access) return { error: "notFound" as const };
  if (!access.canEdit) return { error: "forbidden" as const };
  const participant = await db.meetingParticipant.findFirst({
    where: { id: participantId, meetingId },
  });
  if (!participant) return { error: "notFound" as const };
  return { db, participant };
}

export async function associateParticipantAction(input: unknown): Promise<ParticipantResult> {
  const ctx = await memberCtx();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = associateParticipantSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalidInput" };
  const { meetingId, participantId, memberId } = parsed.data;

  const found = await editableParticipant(ctx, meetingId, participantId);
  if (found.error) return { ok: false, error: found.error };
  const { db, participant } = found;
  // With an email they are external (or already a colleague by email): cannot be linked by name.
  if (participant.email || participant.memberId) return { ok: false, error: "invalidState" };
  const member = await db.member.findFirst({
    where: { id: memberId, status: { not: "INACTIVE" } },
    select: { id: true },
  });
  if (!member) return { ok: false, error: "notFound" };

  const key = nameKey(participant.name);
  // Linking oneself only changes this meeting, unless one is an Admin. And the name of a single
  // colleague always wins: linking it to someone else also changes this meeting only.
  const self = memberId === ctx.memberId && ctx.role !== "ADMIN";
  const namesake = (
    await db.member.findMany({
      where: { status: { in: ["ACTIVE", "INVITED"] } },
      select: { id: true, user: { select: { name: true } } },
    })
  ).filter((m) => nameKey(m.user.name) === key);
  const someoneElses = namesake.length === 1 && namesake[0]!.id !== memberId;
  const meetingOnly = self || someoneElses;
  await db.$transaction(async (tx) => {
    await tx.meetingParticipant.update({
      where: { id: participant.id },
      data: { memberId, matchedBy: "MANUAL", aliasId: null },
    });
    // Only one active link per name: two links at the same time wait for each other.
    await tx.$executeRaw`select pg_advisory_xact_lock(hashtext(${`alias:${ctx.companyId}:${key}`}))`;
    // Linking (someone else, or by the Admin) undoes an earlier "this name is not this colleague".
    if (!self) {
      await tx.participantAlias.updateMany({
        where: { name: key, memberId, rejected: true, removedAt: null },
        data: { removedAt: new Date(), removedById: ctx.memberId },
      });
    }
    const existing = await tx.participantAlias.findFirst({
      where: { name: key, rejected: false, removedAt: null },
      select: { id: true },
    });
    const alias =
      existing || meetingOnly
        ? null
        : await tx.participantAlias.create({
            data: {
              companyId: ctx.companyId,
              name: key,
              displayName: participant.name,
              memberId,
              createdById: ctx.memberId,
            },
          });
    await audit(tx, ctx, {
      entityType: "MeetingParticipant",
      entityId: participant.id,
      action: "participant.associated",
      before: { memberId: null },
      after: { memberId, meetingId, name: participant.name, aliasId: alias?.id ?? null },
    });
  });
  return { ok: true };
}

export async function dissociateParticipantAction(input: unknown): Promise<ParticipantResult> {
  const ctx = await memberCtx();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = dissociateParticipantSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalidInput" };
  const { meetingId, participantId } = parsed.data;

  const found = await editableParticipant(ctx, meetingId, participantId);
  if (found.error) return { ok: false, error: found.error };
  const { db, participant } = found;
  const before = participant.memberId;
  if (!before || !participant.matchedBy || participant.matchedBy === "EMAIL") {
    return { ok: false, error: "invalidState" };
  }

  const key = nameKey(participant.name);
  const now = new Date();
  await db.$transaction(async (tx) => {
    await tx.meetingParticipant.update({
      where: { id: participant.id },
      data: { memberId: null, matchedBy: null, aliasId: null },
    });
    // The mistake does not come back: the stored link goes (with the access it gave in other
    // meetings) and "this name is not this colleague" stays.
    await tx.$executeRaw`select pg_advisory_xact_lock(hashtext(${`alias:${ctx.companyId}:${key}`}))`;
    const saved = await tx.participantAlias.findMany({
      where: { name: key, memberId: before, rejected: false, removedAt: null },
      select: { id: true },
    });
    const ids = saved.map((a) => a.id);
    if (ids.length) {
      await tx.participantAlias.updateMany({
        where: { id: { in: ids } },
        data: { removedAt: now, removedById: ctx.memberId },
      });
    }
    const undone = ids.length
      ? await tx.meetingParticipant.updateMany({
          where: { aliasId: { in: ids }, matchedBy: "ALIAS" },
          data: { memberId: null, matchedBy: null, aliasId: null },
        })
      : { count: 0 };
    const rejectedAlready = await tx.participantAlias.findFirst({
      where: { name: key, memberId: before, rejected: true, removedAt: null },
      select: { id: true },
    });
    if (!rejectedAlready) {
      await tx.participantAlias.create({
        data: {
          companyId: ctx.companyId,
          name: key,
          displayName: participant.name,
          memberId: before,
          rejected: true,
          createdById: ctx.memberId,
        },
      });
    }
    await audit(tx, ctx, {
      entityType: "MeetingParticipant",
      entityId: participant.id,
      action: "participant.dissociated",
      before: { memberId: before, matchedBy: participant.matchedBy },
      after: {
        memberId: null,
        meetingId,
        name: participant.name,
        aliasRemoved: ids.length > 0,
        meetingsUndone: undone.count,
      },
    });
  });
  return { ok: true };
}

export async function removeAliasAction(input: unknown): Promise<ParticipantResult> {
  const ctx = await memberCtx();
  if (!ctx) return { ok: false, error: "forbidden" };
  if (!ctxCan(ctx, "management.access")) return { ok: false, error: "forbidden" };
  const parsed = removeAliasSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalidInput" };

  const db = forCompany(ctx.companyId);
  const alias = await db.participantAlias.findFirst({
    where: { id: parsed.data.aliasId, removedAt: null },
  });
  if (!alias) return { ok: false, error: "notFound" };

  await db.$transaction(async (tx) => {
    await tx.participantAlias.update({
      where: { id: alias.id },
      data: { removedAt: new Date(), removedById: ctx.memberId },
    });
    // The meetings where this link connected the person no longer count them as present.
    const undone = await tx.meetingParticipant.updateMany({
      where: { aliasId: alias.id, matchedBy: "ALIAS" },
      data: { memberId: null, matchedBy: null, aliasId: null },
    });
    await audit(tx, ctx, {
      entityType: "ParticipantAlias",
      entityId: alias.id,
      action: "participantAlias.removed",
      before: { name: alias.displayName, memberId: alias.memberId, rejected: alias.rejected },
      after: { removed: true, meetingsUndone: undone.count },
    });
  });
  return { ok: true };
}
