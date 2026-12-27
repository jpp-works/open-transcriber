import "server-only";
import { randomUUID } from "node:crypto";
import type { MemberCtx } from "@/server/auth/context";
import { ctxCan } from "@/server/auth/context";
import { audit } from "@/server/data/audit";
import type { ScopedDb } from "@/server/data/scoped";
import { extractDocumentText, type ExtractError } from "@/server/documents/extract";
import { BRIEF_MAX_CHARS } from "@/server/integrations/anthropic/prompt";
import type { Storage } from "@/server/storage";
import { companyPrefix } from "@/server/storage/keys";
import { missingFields } from "@/server/templates/template";

// Project context: the documents (PDF, Word or text written in the app) and the brief. Only the
// admin and that project's PM see and change it; for everyone else the project does not exist.
// Everything is logged, except the documents' text (only the name). The demo does not accept files
// or written text (nothing from visitors is stored).

export const MAX_ACTIVE_DOCUMENTS = 20;
export const MAX_TEXT_CHARS = 50_000;
export const MAX_NAME_CHARS = 200;

export const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export type DocumentError =
  ExtractError | "forbidden" | "demoDisabled" | "tooMany" | "invalidInput" | "conflict";

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: DocumentError };

/** The project, if the person can see and change its context (admin or that project's PM). */
export async function contextProject(db: ScopedDb, ctx: MemberCtx, projectId: string) {
  if (!ctxCan(ctx, "project.context", { projectId })) return null;
  return db.project.findFirst({
    where: { id: projectId },
    select: { id: true, code: true, name: true, client: true },
  });
}

/** Locks the project until the end of the transaction (document count, brief versions). */
export async function lockProject(
  tx: Parameters<Parameters<ScopedDb["$transaction"]>[0]>[0],
  id: string,
) {
  await tx.$queryRaw`select id from "Project" where id = ${id} for update`;
}

type Tx = Parameters<Parameters<ScopedDb["$transaction"]>[0]>[0];

/** A document came in, went out or returned: the brief must be made again. */
async function markBriefPending(tx: Tx, projectId: string, now: Date) {
  await tx.project.update({
    where: { id: projectId },
    data: {
      briefState: "PENDING",
      briefStateAt: now,
      briefAttempts: 0,
      briefRevision: { increment: 1 },
    },
  });
}

export const cleanName = (name: string) =>
  name
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_NAME_CHARS);

async function createDocument(
  db: ScopedDb,
  ctx: MemberCtx,
  projectId: string,
  data: {
    kind: "PDF" | "DOCX" | "TEXT";
    name: string;
    text: string;
    truncated?: boolean;
    sizeBytes?: number;
    storageKey?: string;
  },
  now: Date,
): Promise<Result<{ documentId: string }>> {
  return db.$transaction(async (tx) => {
    await lockProject(tx, projectId);
    const active = await tx.projectDocument.count({ where: { projectId, archivedAt: null } });
    if (active >= MAX_ACTIVE_DOCUMENTS) return { ok: false as const, error: "tooMany" as const };
    const doc = await tx.projectDocument.create({
      data: {
        ...data,
        companyId: ctx.companyId,
        projectId,
        createdById: ctx.memberId,
        createdAt: now,
      },
    });
    await markBriefPending(tx, projectId, now);
    await audit(tx, ctx, {
      entityType: "ProjectDocument",
      entityId: doc.id,
      action: data.kind === "TEXT" ? "projectDocument.written" : "projectDocument.uploaded",
      after: { projectId, name: data.name, kind: data.kind, sizeBytes: data.sizeBytes ?? null },
    });
    return { ok: true as const, documentId: doc.id };
  });
}

/**
 * Before reading the file: can the person upload to this project (admin or its PM, outside the
 * demo)? The route calls this before reading the request body.
 */
export async function canUpload(db: ScopedDb, ctx: MemberCtx, projectId: string) {
  if (!(await contextProject(db, ctx, projectId))) return "forbidden" as const;
  if (ctx.isDemo) return "demoDisabled" as const;
  return null;
}

/**
 * Upload a PDF or Word file: the text is read now; the original is stored in the company's folder.
 */
export async function uploadDocument(
  db: ScopedDb,
  storage: Storage,
  ctx: MemberCtx,
  projectId: string,
  file: { name: string; bytes: Uint8Array },
  now: Date,
): Promise<Result<{ documentId: string }>> {
  if (!(await contextProject(db, ctx, projectId))) return { ok: false, error: "forbidden" };
  if (ctx.isDemo) return { ok: false, error: "demoDisabled" };
  const name = cleanName(file.name);
  if (!name) return { ok: false, error: "invalidInput" };
  // Before reading the file: saves the work when no more fit.
  const active = await db.projectDocument.count({ where: { projectId, archivedAt: null } });
  if (active >= MAX_ACTIVE_DOCUMENTS) return { ok: false, error: "tooMany" };

  const extracted = await extractDocumentText(file.bytes);
  if (!extracted.ok) return extracted;
  const key = `${companyPrefix(ctx.companyId)}projects/${projectId}/${randomUUID()}.${extracted.kind === "PDF" ? "pdf" : "docx"}`;
  await storage.put(key, {
    body: file.bytes,
    contentType: extracted.kind === "PDF" ? "application/pdf" : DOCX_TYPE,
  });
  try {
    const result = await createDocument(
      db,
      ctx,
      projectId,
      {
        kind: extracted.kind,
        name,
        text: extracted.text,
        truncated: extracted.truncated,
        sizeBytes: file.bytes.byteLength,
        storageKey: key,
      },
      now,
    );
    if (!result.ok) await storage.remove(key).catch(() => {});
    return result;
  } catch (error) {
    await storage.remove(key).catch(() => {});
    throw error;
  }
}

/** "Write text": a title and free text. */
export async function writeDocument(
  db: ScopedDb,
  ctx: MemberCtx,
  projectId: string,
  input: { title: string; text: string },
  now: Date,
): Promise<Result<{ documentId: string }>> {
  if (!(await contextProject(db, ctx, projectId))) return { ok: false, error: "forbidden" };
  if (ctx.isDemo) return { ok: false, error: "demoDisabled" };
  const name = cleanName(input.title);
  const text = input.text.replace(/\r\n?/g, "\n").trim();
  if (!name || !text || text.length > MAX_TEXT_CHARS) return { ok: false, error: "invalidInput" };
  return createDocument(db, ctx, projectId, { kind: "TEXT", name, text }, now);
}

/** Archive (leaves the brief, stays stored) or restore (goes back in). */
export async function setDocumentArchived(
  db: ScopedDb,
  ctx: MemberCtx,
  documentId: string,
  archived: boolean,
  now: Date,
): Promise<Result<{ projectId: string }>> {
  const doc = await db.projectDocument.findFirst({
    where: { id: documentId },
    select: { id: true, projectId: true, name: true },
  });
  if (!doc || !(await contextProject(db, ctx, doc.projectId))) {
    return { ok: false, error: "forbidden" };
  }
  if (ctx.isDemo) return { ok: false, error: "demoDisabled" };
  return db.$transaction(async (tx) => {
    await lockProject(tx, doc.projectId);
    const current = await tx.projectDocument.findFirstOrThrow({
      where: { id: documentId },
      select: { archivedAt: true },
    });
    if (!!current.archivedAt === archived) return { ok: true as const, projectId: doc.projectId };
    if (!archived) {
      const active = await tx.projectDocument.count({
        where: { projectId: doc.projectId, archivedAt: null },
      });
      if (active >= MAX_ACTIVE_DOCUMENTS) {
        return { ok: false as const, error: "tooMany" as const };
      }
    }
    await tx.projectDocument.update({
      where: { id: documentId },
      data: archived
        ? { archivedAt: now, archivedById: ctx.memberId }
        : { archivedAt: null, archivedById: null },
    });
    await markBriefPending(tx, doc.projectId, now);
    await audit(tx, ctx, {
      entityType: "ProjectDocument",
      entityId: documentId,
      action: archived ? "projectDocument.archived" : "projectDocument.restored",
      after: { projectId: doc.projectId, name: doc.name },
    });
    return { ok: true as const, projectId: doc.projectId };
  });
}

/**
 * Edit the brief by hand: a new version. `baseNumber` is the version the person was looking at; if
 * another came in meanwhile (from someone else or the AI), rejects with "conflict".
 */
export async function editBrief(
  db: ScopedDb,
  ctx: MemberCtx,
  projectId: string,
  input: { baseNumber: number; text: string },
  now: Date,
): Promise<Result<{ number: number }>> {
  if (!(await contextProject(db, ctx, projectId))) return { ok: false, error: "forbidden" };
  if (ctx.isDemo) return { ok: false, error: "demoDisabled" };
  const text = input.text.replace(/\r\n?/g, "\n").trim();
  if (text.length > BRIEF_MAX_CHARS) return { ok: false, error: "invalidInput" };
  return db.$transaction(async (tx) => {
    await lockProject(tx, projectId);
    const last = await tx.projectBrief.findFirst({
      where: { projectId },
      orderBy: { number: "desc" },
      select: { number: true, text: true, sourceIds: true, leftOutIds: true },
    });
    if ((last?.number ?? 0) !== input.baseNumber) {
      return { ok: false as const, error: "conflict" as const };
    }
    if (last && last.text === text) return { ok: true as const, number: last.number };
    const number = (last?.number ?? 0) + 1;
    const brief = await tx.projectBrief.create({
      data: {
        companyId: ctx.companyId,
        projectId,
        number,
        text,
        sourceIds: last?.sourceIds ?? [],
        leftOutIds: last?.leftOutIds ?? [],
        authorId: ctx.memberId,
        createdAt: now,
      },
    });
    await audit(tx, ctx, {
      entityType: "ProjectBrief",
      entityId: brief.id,
      action: "projectBrief.edited",
      after: { projectId, number },
    });
    return { ok: true as const, number };
  });
}

/** "Try again" after the AI fails 3 times. */
export async function retryBrief(
  db: ScopedDb,
  ctx: MemberCtx,
  projectId: string,
  now: Date,
): Promise<Result> {
  if (!(await contextProject(db, ctx, projectId))) return { ok: false, error: "forbidden" };
  if (ctx.isDemo) return { ok: false, error: "demoDisabled" };
  return db.$transaction(async (tx) => {
    const updated = await tx.project.updateMany({
      where: { id: projectId, briefState: "FAILED" },
      data: { briefState: "PENDING", briefStateAt: now, briefAttempts: 0 },
    });
    if (!updated.count) return { ok: false as const, error: "conflict" as const };
    await audit(tx, ctx, {
      entityType: "Project",
      entityId: projectId,
      action: "projectBrief.retried",
      after: { projectId },
    });
    return { ok: true as const };
  });
}

/** The original of an uploaded document, for download (logged). */
export async function documentOriginal(
  db: ScopedDb,
  ctx: MemberCtx,
  projectId: string,
  documentId: string,
) {
  const doc = await db.projectDocument.findFirst({
    where: { id: documentId, projectId },
    select: { id: true, projectId: true, name: true, kind: true, storageKey: true },
  });
  if (!doc?.storageKey || !(await contextProject(db, ctx, doc.projectId))) return null;
  return doc as typeof doc & { storageKey: string };
}

/** Logs the download of the original (after the file is found in the bucket). */
export async function recordDownload(
  db: ScopedDb,
  ctx: MemberCtx,
  doc: { id: string; projectId: string; name: string },
) {
  await audit(db, ctx, {
    entityType: "ProjectDocument",
    entityId: doc.id,
    action: "projectDocument.downloaded",
    after: { projectId: doc.projectId, name: doc.name },
  });
}

/** The "Project context" panel: documents, current brief, versions and status. */
export async function loadProjectContext(db: ScopedDb, ctx: MemberCtx, projectId: string) {
  const project = await contextProject(db, ctx, projectId);
  if (!project) return null;
  const [state, documents, briefs, template] = await Promise.all([
    db.project.findFirstOrThrow({
      where: { id: projectId },
      select: { briefState: true },
    }),
    db.projectDocument.findMany({
      where: { projectId },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      select: {
        id: true,
        kind: true,
        name: true,
        sizeBytes: true,
        createdAt: true,
        archivedAt: true,
        truncated: true,
        createdBy: { select: { user: { select: { name: true } } } },
      },
    }),
    db.projectBrief.findMany({
      where: { projectId },
      orderBy: { number: "desc" },
      select: {
        number: true,
        text: true,
        sourceIds: true,
        leftOutIds: true,
        createdAt: true,
        author: { select: { user: { select: { name: true } } } },
      },
    }),
    // The active minutes template.
    db.projectTemplate.findFirst({
      where: { projectId, archivedAt: null },
      select: {
        id: true,
        name: true,
        fields: true,
        createdAt: true,
        createdBy: { select: { user: { select: { name: true } } } },
      },
    }),
  ]);
  const nameOf = new Map(documents.map((d) => [d.id, d.name]));
  return {
    project,
    canWrite: !ctx.isDemo,
    briefState: state.briefState,
    documents: documents.map((d) => ({
      id: d.id,
      kind: d.kind,
      name: d.name,
      sizeBytes: d.sizeBytes,
      createdAt: d.createdAt.toISOString(),
      createdBy: d.createdBy.user.name,
      archived: !!d.archivedAt,
      truncated: d.truncated,
    })),
    briefs: briefs.map((b) => ({
      number: b.number,
      text: b.text,
      createdAt: b.createdAt.toISOString(),
      author: b.author?.user.name ?? null,
      sources: b.sourceIds.flatMap((id) => nameOf.get(id) ?? []),
      leftOut: b.leftOutIds.flatMap((id) => nameOf.get(id) ?? []),
    })),
    template: template && {
      id: template.id,
      name: template.name,
      createdAt: template.createdAt.toISOString(),
      createdBy: template.createdBy.user.name,
      missing: missingFields(template.fields),
    },
  };
}

export type ProjectContext = NonNullable<Awaited<ReturnType<typeof loadProjectContext>>>;
