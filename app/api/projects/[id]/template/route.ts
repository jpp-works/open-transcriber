import { getAppCtx } from "@/server/auth/session";
import { forCompany } from "@/server/data/db";
import { MAX_FILE_BYTES } from "@/server/documents/extract";
import { json, MAX_BODY_BYTES, readLimited, sameOrigin } from "@/server/http/upload";
import { canUpload } from "@/server/projects/documents";
import {
  recordTemplateDownload,
  templateOriginal,
  uploadTemplate,
} from "@/server/projects/templates";
import { fileStorage } from "@/server/storage";

// The project's minutes template: POST uploads or replaces it; GET downloads the active one. Admin
// or the project's PM (server/projects/templates.ts); for everyone else the project does not exist
// (404). Requests from the app itself only.

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return json({ ok: false, error: "forbidden" }, 403);
  const [{ id }, ctx] = await Promise.all([params, getAppCtx()]);
  if (ctx?.kind !== "member") return json({ ok: false, error: "forbidden" }, 401);
  // Before reading the body: anyone who may not upload to this project never gets to send the file.
  const db = forCompany(ctx.companyId);
  const refused = await canUpload(db, ctx, id);
  if (refused) return json({ ok: false, error: refused }, refused === "forbidden" ? 404 : 422);
  const length = Number(request.headers.get("content-length") ?? NaN);
  if (!Number.isFinite(length) || length <= 0) {
    return json({ ok: false, error: "invalidInput" }, 411);
  }
  if (length > MAX_BODY_BYTES) return json({ ok: false, error: "tooBig" }, 413);
  const body = await readLimited(request, MAX_BODY_BYTES);
  if (!body) return json({ ok: false, error: "tooBig" }, 413);

  let file: FormDataEntryValue | null;
  try {
    const type = request.headers.get("content-type") ?? "";
    file = (await new Response(body, { headers: { "content-type": type } }).formData()).get("file");
  } catch {
    return json({ ok: false, error: "invalidInput" }, 400);
  }
  if (!(file instanceof File) || file.size === 0) {
    return json({ ok: false, error: "invalidInput" }, 400);
  }
  if (file.size > MAX_FILE_BYTES) return json({ ok: false, error: "tooBig" }, 413);

  const result = await uploadTemplate(
    db,
    fileStorage(),
    ctx,
    id,
    { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) },
    new Date(),
  );
  if (!result.ok) return json(result, result.error === "forbidden" ? 404 : 422);
  return json(result);
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  // Only from within the app (a link on another site cannot record fake downloads).
  if (request.headers.get("sec-fetch-site") === "cross-site") {
    return new Response(null, { status: 403 });
  }
  const [{ id }, ctx] = await Promise.all([params, getAppCtx()]);
  if (ctx?.kind !== "member") return new Response(null, { status: 401 });
  const db = forCompany(ctx.companyId);
  const template = await templateOriginal(db, ctx, id);
  if (!template) return new Response(null, { status: 404 });
  const file = await fileStorage().get(template.storageKey);
  if (!file) return new Response(null, { status: 404 });
  await recordTemplateDownload(db, ctx, template, id);
  const name = template.name.toLowerCase().endsWith(".docx")
    ? template.name
    : `${template.name.replace(/\.dotx$/i, "")}.docx`;
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return new Response(Buffer.from(file.body), {
    headers: {
      "Content-Type": file.contentType,
      "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}
