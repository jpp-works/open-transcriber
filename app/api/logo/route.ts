import { getCtx } from "@/server/auth/session";
import { forCompany } from "@/server/data/db";
import { fileStorage } from "@/server/storage";

// Logo of the session's company (top bar and Admin › Settings). Only people in the company see it,
// and only the current logo: the key is in the URL for caching, but it must be the company's own.
export async function GET(request: Request) {
  const ctx = await getCtx();
  if (ctx?.kind !== "member") return new Response(null, { status: 401 });
  const key = new URL(request.url).searchParams.get("k");
  const company = await forCompany(ctx.companyId).company.findFirst({
    select: { logoKey: true },
  });
  if (!key || !company?.logoKey || key !== company.logoKey) {
    return new Response(null, { status: 404 });
  }
  const file = await fileStorage().get(key);
  if (!file) return new Response(null, { status: 404 });
  return new Response(Buffer.from(file.body), {
    headers: {
      "Content-Type": file.contentType,
      // Every new image gets another key: it can stay cached forever.
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      // An SVG opened directly runs no scripts.
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    },
  });
}
