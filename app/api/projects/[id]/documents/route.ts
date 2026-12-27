import { getAppCtx } from "@/server/auth/session";
import { forCompany } from "@/server/data/db";
import { MAX_FILE_BYTES } from "@/server/documents/extract";
import { json, MAX_BODY_BYTES, readLimited, sameOrigin } from "@/server/http/upload";
import { scheduleBrief } from "@/server/projects/brief-runner";
import { canUpload, uploadDocument } from "@/server/projects/documents";
import { fileStorage } from "@/server/storage";

// Uploads a project document (PDF or Word, up to 10 MB). A route of its own, so the 1 MB limit of
// all Server Actions stays. Same rules as the actions: valid session, admin or the project's PM (in
// server/projects/documents.ts) and requests from the app itself only.

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return json({ ok: false, error: "forbidden" }, 403);
  const [{ id }, ctx] = await Promise.all([params, getAppCtx()]);
  if (ctx?.kind !== "member") return json({ ok: false, error: "forbidden" }, 401);
  // Before reading the body: anyone who may not upload to this project never gets to send the file.
  const db = forCompany(ctx.companyId);
  const refused = await canUpload(db, ctx, id);
  if (refused) return json({ ok: false, error: refused }, refused === "forbidden" ? 404 : 422);
  // The size must be declared, and reading stops past the limit (even if the declaration is false).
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

  const result = await uploadDocument(
    db,
    fileStorage(),
    ctx,
    id,
    { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) },
    new Date(),
  );
  if (!result.ok) {
    return json(result, result.error === "forbidden" ? 404 : 422);
  }
  scheduleBrief(id);
  return json({ ok: true });
}
