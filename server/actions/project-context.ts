"use server";

import {
  documentArchiveSchema,
  editBriefSchema,
  projectIdSchema,
  writeDocumentSchema,
} from "@/lib/schemas/project-context";
import type { MemberCtx } from "@/server/auth/context";
import { getActionCtx } from "@/server/auth/session";
import { forCompany } from "@/server/data/db";
import { scheduleBrief, scheduleBriefResume } from "@/server/projects/brief-runner";
import {
  editBrief,
  loadProjectContext,
  retryBrief,
  setDocumentArchived,
  writeDocument,
  type DocumentError,
  type ProjectContext,
} from "@/server/projects/documents";
import { removeTemplate, type TemplateActionError } from "@/server/projects/templates";

// "Project context" panel: read, write text, archive and restore, edit the brief and try again.
// File uploads go through their own route (app/api/projects/[id]/documents), because of the size.
// Permissions in server/projects/documents.ts (admin or that project's PM).

type Failure = { ok: false; error: DocumentError };

async function memberCtx(): Promise<MemberCtx | null> {
  const ctx = await getActionCtx();
  return ctx?.kind === "member" ? ctx : null;
}

export async function loadProjectContextAction(
  input: unknown,
): Promise<{ ok: true; context: ProjectContext } | Failure> {
  const ctx = await memberCtx();
  const parsed = projectIdSchema.safeParse(input);
  if (!ctx || !parsed.success) return { ok: false, error: "forbidden" };
  const context = await loadProjectContext(forCompany(ctx.companyId), ctx, parsed.data.projectId);
  if (!context) return { ok: false, error: "forbidden" };
  // Safety net: a pending or stuck brief runs again.
  if (context.briefState === "PENDING" || context.briefState === "GENERATING") {
    scheduleBriefResume(ctx.companyId);
  }
  return { ok: true, context };
}

export async function writeDocumentAction(input: unknown): Promise<{ ok: true } | Failure> {
  const ctx = await memberCtx();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = writeDocumentSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalidInput" };
  const { projectId, ...rest } = parsed.data;
  const result = await writeDocument(forCompany(ctx.companyId), ctx, projectId, rest, new Date());
  if (!result.ok) return result;
  scheduleBrief(projectId);
  return { ok: true };
}

export async function setDocumentArchivedAction(input: unknown): Promise<{ ok: true } | Failure> {
  const ctx = await memberCtx();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = documentArchiveSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalidInput" };
  const result = await setDocumentArchived(
    forCompany(ctx.companyId),
    ctx,
    parsed.data.documentId,
    parsed.data.archived,
    new Date(),
  );
  if (!result.ok) return result;
  scheduleBrief(result.projectId);
  return { ok: true };
}

export async function editBriefAction(
  input: unknown,
): Promise<{ ok: true; number: number } | Failure> {
  const ctx = await memberCtx();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = editBriefSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalidInput" };
  const { projectId, ...rest } = parsed.data;
  return editBrief(forCompany(ctx.companyId), ctx, projectId, rest, new Date());
}

export async function retryBriefAction(input: unknown): Promise<{ ok: true } | Failure> {
  const ctx = await memberCtx();
  const parsed = projectIdSchema.safeParse(input);
  if (!ctx || !parsed.success) return { ok: false, error: "forbidden" };
  const result = await retryBrief(
    forCompany(ctx.companyId),
    ctx,
    parsed.data.projectId,
    new Date(),
  );
  if (!result.ok) return result;
  scheduleBrief(parsed.data.projectId);
  return { ok: true };
}

/** "Remove" the minutes template: it is archived. */
export async function removeTemplateAction(
  input: unknown,
): Promise<{ ok: true } | { ok: false; error: TemplateActionError }> {
  const ctx = await memberCtx();
  const parsed = projectIdSchema.safeParse(input);
  if (!ctx || !parsed.success) return { ok: false, error: "forbidden" };
  const result = await removeTemplate(
    forCompany(ctx.companyId),
    ctx,
    parsed.data.projectId,
    new Date(),
  );
  return result.ok ? { ok: true } : { ok: false, error: result.error };
}
