import { getAppCtx } from "@/server/auth/session";
import { forCompany } from "@/server/data/db";
import { buildExport } from "@/server/exports/document";
import { toDocx, toMarkdown, toPdf } from "@/server/exports/formats";
import { templateData } from "@/server/exports/template-data";
import { meetingAccess } from "@/server/meetings/access";
import { activeTemplate } from "@/server/projects/templates";
import { fileStorage } from "@/server/storage";
import { fillTemplate } from "@/server/templates/template";

// Exports the meeting (?formato=pdf|docx|md, &transcricao=1): generated on the spot and downloaded,
// never stored. Allowed for whoever may share it (admin, the project's PM, attendees); for everyone
// else the meeting does not exist (404). formato=ata: Word filled into the template of the
// meeting's project, without the transcript.

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const TYPES = {
  pdf: "application/pdf",
  ata: DOCX,
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  md: "text/markdown; charset=utf-8",
} as const;

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const [{ id }, ctx] = await Promise.all([params, getAppCtx()]);
  if (ctx?.kind !== "member") return new Response(null, { status: 401 });
  const url = new URL(request.url);
  const format = url.searchParams.get("formato") as keyof typeof TYPES | null;
  if (!format || !(format in TYPES)) return new Response(null, { status: 400 });

  const db = forCompany(ctx.companyId);
  const access = await meetingAccess(db, ctx, id);
  if (!access || !access.canShare) return new Response(null, { status: 404 });

  if (format === "ata") {
    // The template may have been removed, or the meeting moved to another project, after the page
    // was opened.
    const projectId = access.meeting.projectId;
    const template = projectId ? await activeTemplate(db, projectId) : null;
    const file = template ? await fileStorage().get(template.storageKey) : null;
    if (!file) return Response.json({ ok: false, error: "noTemplate" }, { status: 409 });
    const { data, fileName } = await templateData(db, id, {
      locale: ctx.locale,
      timeZone: ctx.companyTimeZone,
    });
    const filled = await fillTemplate(file.body, data);
    if (!filled) return Response.json({ ok: false, error: "templateFailed" }, { status: 422 });
    const name = `${fileName}.docx`;
    return new Response(new Uint8Array(filled), {
      headers: {
        "Content-Type": DOCX,
        "Content-Disposition": `attachment; filename="${name}"; filename*=UTF-8''${encodeURIComponent(name)}`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  }

  const doc = await buildExport(db, id, {
    locale: ctx.locale,
    timeZone: ctx.companyTimeZone,
    transcript: url.searchParams.get("transcricao") === "1",
  });
  const body =
    format === "md" ? toMarkdown(doc) : format === "docx" ? await toDocx(doc) : await toPdf(doc);
  const name = `${doc.fileName}.${format}`;
  return new Response(typeof body === "string" ? body : new Uint8Array(body), {
    headers: {
      "Content-Type": TYPES[format],
      "Content-Disposition": `attachment; filename="${name}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      "Cache-Control": "private, no-store",
    },
  });
}
