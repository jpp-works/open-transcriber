import { getAppCtx } from "@/server/auth/session";
import { exampleTemplate } from "@/server/templates/example";

// Downloads the example minutes template. Requires a company session; the file is always the same
// and contains nobody's data.
export async function GET() {
  const ctx = await getAppCtx();
  if (ctx?.kind !== "member") return new Response(null, { status: 401 });
  const { bytes, fileName } = await exampleTemplate(ctx.locale);
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "Content-Disposition": `attachment; filename="${fileName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}
