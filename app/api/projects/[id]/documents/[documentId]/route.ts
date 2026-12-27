import { getAppCtx } from "@/server/auth/session";
import { forCompany } from "@/server/data/db";
import { documentOriginal, recordDownload } from "@/server/projects/documents";
import { fileStorage } from "@/server/storage";

// Downloads the original of an uploaded document (admin or the project's PM). Recorded in the
// activity log. For everyone else the document does not exist (404).
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string; documentId: string }> },
) {
  // Only from within the app (a link on another site cannot record fake downloads).
  if (request.headers.get("sec-fetch-site") === "cross-site") {
    return new Response(null, { status: 403 });
  }
  const [{ id, documentId }, ctx] = await Promise.all([params, getAppCtx()]);
  if (ctx?.kind !== "member") return new Response(null, { status: 401 });
  const doc = await documentOriginal(forCompany(ctx.companyId), ctx, id, documentId);
  if (!doc) return new Response(null, { status: 404 });
  const file = await fileStorage().get(doc.storageKey);
  if (!file) return new Response(null, { status: 404 });
  await recordDownload(forCompany(ctx.companyId), ctx, doc);
  const ext = doc.kind === "PDF" ? ".pdf" : ".docx";
  const name = doc.name.toLowerCase().endsWith(ext) ? doc.name : `${doc.name}${ext}`;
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
