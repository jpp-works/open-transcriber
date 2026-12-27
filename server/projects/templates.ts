import "server-only";
import { randomUUID } from "node:crypto";
import type { MemberCtx } from "@/server/auth/context";
import { audit } from "@/server/data/audit";
import type { ScopedDb } from "@/server/data/scoped";
import type { Storage } from "@/server/storage";
import { companyPrefix } from "@/server/storage/keys";
import { inspectTemplate, type TemplateError } from "@/server/templates/template";
import { cleanName, contextProject, DOCX_TYPE, lockProject } from "./documents";

// Minutes template per project. The admin and the project's PM (the same as for the project
// context) upload, replace, remove and download it. A single active template per project; the
// outgoing one is archived, nothing is deleted. Everything is logged. The demo cannot upload or
// remove.

export type TemplateActionError = TemplateError | "forbidden" | "demoDisabled" | "invalidInput";
type Result<T = object> =
  ({ ok: true } & T) | { ok: false; error: TemplateActionError; detail?: string | null };

/**
 * Upload (or replace) the template: checked, stored in the company's folder, the previous one
 * archived.
 */
export async function uploadTemplate(
  db: ScopedDb,
  storage: Storage,
  ctx: MemberCtx,
  projectId: string,
  file: { name: string; bytes: Uint8Array },
  now: Date,
): Promise<Result<{ templateId: string; fields: string[] }>> {
  if (!(await contextProject(db, ctx, projectId))) return { ok: false, error: "forbidden" };
  if (ctx.isDemo) return { ok: false, error: "demoDisabled" };
  const name = cleanName(file.name);
  if (!name) return { ok: false, error: "invalidInput" };

  const inspected = await inspectTemplate(file.bytes);
  if (!inspected.ok) return inspected;
  const key = `${companyPrefix(ctx.companyId)}projects/${projectId}/templates/${randomUUID()}.docx`;
  // The file first; if the database fails, it leaves the bucket (nothing is left loose).
  await storage.put(key, { body: inspected.bytes, contentType: DOCX_TYPE });
  try {
    const created = await db.$transaction(async (tx) => {
      await lockProject(tx, projectId);
      const previous = await tx.projectTemplate.findFirst({
        where: { projectId, archivedAt: null },
        select: { id: true },
      });
      if (previous) {
        await tx.projectTemplate.update({
          where: { id: previous.id },
          data: { archivedAt: now, archivedById: ctx.memberId },
        });
      }
      const template = await tx.projectTemplate.create({
        data: {
          companyId: ctx.companyId,
          projectId,
          name,
          sizeBytes: inspected.bytes.byteLength,
          storageKey: key,
          fields: inspected.fields,
          createdById: ctx.memberId,
          createdAt: now,
        },
      });
      await audit(tx, ctx, {
        entityType: "ProjectTemplate",
        entityId: template.id,
        action: previous ? "projectTemplate.replaced" : "projectTemplate.uploaded",
        after: {
          projectId,
          name,
          sizeBytes: inspected.bytes.byteLength,
          fields: inspected.fields,
          ...(previous && { replaced: previous.id }),
        },
      });
      return template;
    });
    return { ok: true, templateId: created.id, fields: inspected.fields };
  } catch (error) {
    await storage.remove(key).catch(() => {});
    throw error;
  }
}

/** Remove the template: it is archived; the project's minutes go back to the normal Word file. */
export async function removeTemplate(
  db: ScopedDb,
  ctx: MemberCtx,
  projectId: string,
  now: Date,
): Promise<Result> {
  if (!(await contextProject(db, ctx, projectId))) return { ok: false, error: "forbidden" };
  if (ctx.isDemo) return { ok: false, error: "demoDisabled" };
  return db.$transaction(async (tx) => {
    await lockProject(tx, projectId);
    const current = await tx.projectTemplate.findFirst({
      where: { projectId, archivedAt: null },
      select: { id: true, name: true },
    });
    if (!current) return { ok: true as const };
    await tx.projectTemplate.update({
      where: { id: current.id },
      data: { archivedAt: now, archivedById: ctx.memberId },
    });
    await audit(tx, ctx, {
      entityType: "ProjectTemplate",
      entityId: current.id,
      action: "projectTemplate.removed",
      after: { projectId, name: current.name },
    });
    return { ok: true as const };
  });
}

/** A project's active template (for exporting). */
export function activeTemplate(db: ScopedDb, projectId: string) {
  return db.projectTemplate.findFirst({
    where: { projectId, archivedAt: null },
    select: { id: true, name: true, storageKey: true },
  });
}

/** Download the active template (admin and the project's PM). The route logs after reading it. */
export async function templateOriginal(db: ScopedDb, ctx: MemberCtx, projectId: string) {
  if (!(await contextProject(db, ctx, projectId))) return null;
  return activeTemplate(db, projectId);
}

export async function recordTemplateDownload(
  db: ScopedDb,
  ctx: MemberCtx,
  template: { id: string; name: string },
  projectId: string,
) {
  await audit(db, ctx, {
    entityType: "ProjectTemplate",
    entityId: template.id,
    action: "projectTemplate.downloaded",
    after: { projectId, name: template.name },
  });
}
