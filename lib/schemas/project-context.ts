import * as z from "zod";

// Project context. The same limits in the browser and on the server.

export const DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;
export const DOCUMENT_TEXT_MAX_CHARS = 50_000;
export const DOCUMENT_TITLE_MAX_CHARS = 200;
export const BRIEF_TEXT_MAX_CHARS = 8000;

const id = z.string().min(1).max(64);

export const writeDocumentSchema = z.object({
  projectId: id,
  title: z.string().trim().min(1).max(DOCUMENT_TITLE_MAX_CHARS),
  text: z.string().trim().min(1).max(DOCUMENT_TEXT_MAX_CHARS),
});

export const documentArchiveSchema = z.object({ documentId: id, archived: z.boolean() });

export const editBriefSchema = z.object({
  projectId: id,
  baseNumber: z.number().int().min(0),
  text: z.string().max(BRIEF_TEXT_MAX_CHARS),
});

export const projectIdSchema = z.object({ projectId: id });
