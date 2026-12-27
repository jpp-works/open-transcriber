"use server";

import * as z from "zod";
import { projectSchema, projectTeamSchema } from "@/lib/schemas/projects";
import { ctxCan, type MemberCtx } from "@/server/auth/context";
import { getActionCtx } from "@/server/auth/session";
import { audit, changes } from "@/server/data/audit";
import { forCompany } from "@/server/data/db";

// Admin › Projects: create and edit projects and choose the PMs and team. Admin only. Every write
// goes into the activity log.

export type ProjectError =
  "invalidInput" | "codeTaken" | "pmNotAllowed" | "pmAndMember" | "notFound" | "generic";

export type ProjectResult = { ok: true; id: string } | { ok: false; error: ProjectError };

async function adminCtx(): Promise<MemberCtx | null> {
  const ctx = await getActionCtx();
  if (!ctx || ctx.kind !== "member" || !ctxCan(ctx, "management.access")) return null;
  return ctx;
}

/** Postgres unique key error (the project code already exists in the company). */
const isUniqueViolation = (error: unknown) =>
  typeof error === "object" && error !== null && "code" in error && error.code === "P2002";

/** New project: code (unique in the company), name and optional client. */
export async function createProjectAction(input: unknown): Promise<ProjectResult> {
  const ctx = await adminCtx();
  if (!ctx) return { ok: false, error: "generic" };
  const parsed = projectSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalidInput" };
  const { code, name, client } = parsed.data;
  const db = forCompany(ctx.companyId);
  if (await db.project.findFirst({ where: { code } })) return { ok: false, error: "codeTaken" };
  try {
    const project = await db.$transaction(async (tx) => {
      const created = await tx.project.create({
        data: { companyId: ctx.companyId, code, name, client: client || null },
      });
      await audit(tx, ctx, {
        entityType: "Project",
        entityId: created.id,
        action: "project.created",
        after: { code, name, client: client || null },
      });
      return created;
    });
    return { ok: true, id: project.id };
  } catch (error) {
    // Two admins creating the same code at the same time: the database rejects the second.
    if (isUniqueViolation(error)) return { ok: false, error: "codeTaken" };
    throw error;
  }
}

/** Edit a project's code, name and client. */
export async function updateProjectAction(input: unknown): Promise<ProjectResult> {
  const ctx = await adminCtx();
  if (!ctx) return { ok: false, error: "generic" };
  const parsed = projectSchema.extend({ id: z.string().min(1) }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalidInput" };
  const { id, code, name, client } = parsed.data;
  const db = forCompany(ctx.companyId);
  const project = await db.project.findFirst({ where: { id } });
  if (!project) return { ok: false, error: "notFound" };
  if (await db.project.findFirst({ where: { code, id: { not: id } } })) {
    return { ok: false, error: "codeTaken" };
  }
  const diff = changes(
    { code: project.code, name: project.name, client: project.client },
    { code, name, client: client || null },
  );
  if (!diff.changed) return { ok: true, id };
  try {
    await db.$transaction(async (tx) => {
      await tx.project.update({ where: { id }, data: { code, name, client: client || null } });
      await audit(tx, ctx, {
        entityType: "Project",
        entityId: id,
        action: "project.updated",
        before: diff.before,
        after: diff.after,
      });
    });
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, error: "codeTaken" };
    throw error;
  }
  return { ok: true, id };
}

/**
 * "Save changes": the PMs and team as they should end up. Only people in the company; PM only for
 * those with PM or admin access; each person is either PM or on the team, never both.
 */
export async function saveProjectTeamAction(input: unknown): Promise<ProjectResult> {
  const ctx = await adminCtx();
  if (!ctx) return { ok: false, error: "generic" };
  const parsed = projectTeamSchema.safeParse(input);
  if (!parsed.success) {
    const pmAndMember = parsed.error.issues.some((i) => i.message === "pmAndMember");
    return { ok: false, error: pmAndMember ? "pmAndMember" : "invalidInput" };
  }
  const { projectId } = parsed.data;
  const pmIds = [...new Set(parsed.data.pmIds)];
  const memberIds = [...new Set(parsed.data.memberIds)];
  const db = forCompany(ctx.companyId);
  const project = await db.project.findFirst({
    where: { id: projectId },
    include: { managers: true, members: true },
  });
  if (!project) return { ok: false, error: "notFound" };

  const people = await db.member.findMany({
    where: { id: { in: [...pmIds, ...memberIds] } },
    select: { id: true, access: true },
  });
  if (people.length !== pmIds.length + memberIds.length) return { ok: false, error: "notFound" };
  const access = new Map(people.map((p) => [p.id, p.access]));
  if (pmIds.some((id) => access.get(id) === "USER")) return { ok: false, error: "pmNotAllowed" };

  const before = {
    pmIds: project.managers.map((m) => m.memberId),
    memberIds: project.members.map((m) => m.memberId),
  };
  await db.$transaction(async (tx) => {
    // Remove first and add later: this way, moving someone from PM to team (or the reverse) never
    // finds them still in the other role.
    await tx.projectManager.deleteMany({ where: { projectId, memberId: { notIn: pmIds } } });
    await tx.projectMember.deleteMany({ where: { projectId, memberId: { notIn: memberIds } } });
    const newPms = pmIds.filter((id) => !before.pmIds.includes(id));
    const newMembers = memberIds.filter((id) => !before.memberIds.includes(id));
    if (newPms.length > 0) {
      await tx.projectManager.createMany({
        data: newPms.map((memberId) => ({ companyId: ctx.companyId, projectId, memberId })),
      });
    }
    if (newMembers.length > 0) {
      await tx.projectMember.createMany({
        data: newMembers.map((memberId) => ({ companyId: ctx.companyId, projectId, memberId })),
      });
    }
    await audit(tx, ctx, {
      entityType: "Project",
      entityId: projectId,
      action: "project.teamChanged",
      before,
      after: { pmIds, memberIds },
    });
  });
  return { ok: true, id: projectId };
}
