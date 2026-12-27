"use server";

import * as z from "zod";
import { sharingRuleSchema } from "@/lib/schemas/sharing-rules";
import { ctxCan, type MemberCtx } from "@/server/auth/context";
import { getActionCtx } from "@/server/auth/session";
import { audit } from "@/server/data/audit";
import { forCompany } from "@/server/data/db";
import type { ScopedDb } from "@/server/data/scoped";

// Admin › Auto-sharing: create, edit, turn on or off and delete rules. Admin only; every write goes
// into the activity log. Deleting does not take back what was already shared.

export type SharingRuleError = "invalidInput" | "notFound" | "forbidden";
export type SharingRuleResult = { ok: true; id: string } | { ok: false; error: SharingRuleError };

async function adminCtx(): Promise<MemberCtx | null> {
  const ctx = await getActionCtx();
  return ctx?.kind === "member" && ctxCan(ctx, "management.access") ? ctx : null;
}

const idSchema = z.string().min(1);

/** The project and the people must belong to this company; the people, not deactivated. */
async function valid(db: ScopedDb, rule: z.output<typeof sharingRuleSchema>) {
  if (rule.projectId && !(await db.project.findFirst({ where: { id: rule.projectId } }))) {
    return false;
  }
  const ids = [...new Set(rule.memberIds)];
  const people = await db.member.count({ where: { id: { in: ids }, status: { not: "INACTIVE" } } });
  return people === ids.length;
}

const snapshot = (rule: z.output<typeof sharingRuleSchema>) => ({
  kind: rule.kind,
  projectId: rule.projectId,
  team: rule.team,
  externals: rule.externals,
  memberIds: [...new Set(rule.memberIds)].sort(),
  includeTasks: rule.includeTasks,
  includeTranscript: rule.includeTranscript,
});

export async function createSharingRuleAction(input: unknown): Promise<SharingRuleResult> {
  const ctx = await adminCtx();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = sharingRuleSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalidInput" };
  const db = forCompany(ctx.companyId);
  if (!(await valid(db, parsed.data))) return { ok: false, error: "invalidInput" };
  const { memberIds, ...fields } = snapshot(parsed.data);
  const rule = await db.$transaction(async (tx) => {
    const created = await tx.sharingRule.create({
      data: { companyId: ctx.companyId, ...fields },
    });
    await tx.sharingRulePerson.createMany({
      data: memberIds.map((memberId) => ({
        companyId: ctx.companyId,
        ruleId: created.id,
        memberId,
      })),
    });
    await audit(tx, ctx, {
      entityType: "SharingRule",
      entityId: created.id,
      action: "sharingRule.created",
      after: { ...fields, memberIds },
    });
    return created;
  });
  return { ok: true, id: rule.id };
}

export async function updateSharingRuleAction(
  id: unknown,
  input: unknown,
): Promise<SharingRuleResult> {
  const ctx = await adminCtx();
  if (!ctx) return { ok: false, error: "forbidden" };
  const ruleId = idSchema.safeParse(id);
  const parsed = sharingRuleSchema.safeParse(input);
  if (!ruleId.success || !parsed.success) return { ok: false, error: "invalidInput" };
  const db = forCompany(ctx.companyId);
  const before = await db.sharingRule.findFirst({
    where: { id: ruleId.data },
    include: { people: { select: { memberId: true } } },
  });
  if (!before) return { ok: false, error: "notFound" };
  if (!(await valid(db, parsed.data))) return { ok: false, error: "invalidInput" };
  const { memberIds, ...fields } = snapshot(parsed.data);
  await db.$transaction(async (tx) => {
    await tx.sharingRule.update({ where: { id: before.id }, data: fields });
    await tx.sharingRulePerson.deleteMany({ where: { ruleId: before.id } });
    await tx.sharingRulePerson.createMany({
      data: memberIds.map((memberId) => ({
        companyId: ctx.companyId,
        ruleId: before.id,
        memberId,
      })),
    });
    await audit(tx, ctx, {
      entityType: "SharingRule",
      entityId: before.id,
      action: "sharingRule.updated",
      before: {
        kind: before.kind,
        projectId: before.projectId,
        team: before.team,
        externals: before.externals,
        memberIds: before.people.map((p) => p.memberId).sort(),
        includeTasks: before.includeTasks,
        includeTranscript: before.includeTranscript,
      },
      after: { ...fields, memberIds },
    });
  });
  return { ok: true, id: before.id };
}

/** Turn on or off: the next meetings start (or stop) being shared. */
export async function setSharingRuleEnabledAction(
  id: unknown,
  enabled: unknown,
): Promise<SharingRuleResult> {
  const ctx = await adminCtx();
  if (!ctx) return { ok: false, error: "forbidden" };
  const ruleId = idSchema.safeParse(id);
  const on = z.boolean().safeParse(enabled);
  if (!ruleId.success || !on.success) return { ok: false, error: "invalidInput" };
  const db = forCompany(ctx.companyId);
  const rule = await db.sharingRule.findFirst({ where: { id: ruleId.data } });
  if (!rule) return { ok: false, error: "notFound" };
  if (rule.enabled === on.data) return { ok: true, id: rule.id };
  await db.$transaction(async (tx) => {
    await tx.sharingRule.update({ where: { id: rule.id }, data: { enabled: on.data } });
    await audit(tx, ctx, {
      entityType: "SharingRule",
      entityId: rule.id,
      action: on.data ? "sharingRule.enabled" : "sharingRule.disabled",
      before: { enabled: rule.enabled },
      after: { enabled: on.data },
    });
  });
  return { ok: true, id: rule.id };
}

/** Delete (confirmed on screen): what was already shared stays shared. */
export async function deleteSharingRuleAction(id: unknown): Promise<SharingRuleResult> {
  const ctx = await adminCtx();
  if (!ctx) return { ok: false, error: "forbidden" };
  const ruleId = idSchema.safeParse(id);
  if (!ruleId.success) return { ok: false, error: "invalidInput" };
  const db = forCompany(ctx.companyId);
  const rule = await db.sharingRule.findFirst({
    where: { id: ruleId.data },
    include: { people: { select: { memberId: true } } },
  });
  if (!rule) return { ok: false, error: "notFound" };
  await db.$transaction(async (tx) => {
    await tx.sharingRulePerson.deleteMany({ where: { ruleId: rule.id } });
    await tx.sharingRule.delete({ where: { id: rule.id } });
    await audit(tx, ctx, {
      entityType: "SharingRule",
      entityId: rule.id,
      action: "sharingRule.deleted",
      before: {
        kind: rule.kind,
        projectId: rule.projectId,
        team: rule.team,
        externals: rule.externals,
        memberIds: rule.people.map((p) => p.memberId).sort(),
        includeTasks: rule.includeTasks,
        includeTranscript: rule.includeTranscript,
        enabled: rule.enabled,
      },
    });
  });
  return { ok: true, id: rule.id };
}
