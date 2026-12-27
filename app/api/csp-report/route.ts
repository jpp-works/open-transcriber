import { headers } from "next/headers";
import { createRateLimiter, clientIp } from "@/server/demo/rate-limit";
import { readLimited } from "@/server/http/upload";
import { summarizeCspReport } from "@/server/security/csp-report";

// CSP reports (next.config.ts). Open to everyone, because browsers send them: small body, at most
// 30 per minute per IP, and only the directive and the blocked domain are logged.

const MAX_BYTES = 16_384;
const limiter = createRateLimiter({ limit: 30, windowMs: 60_000 });

export async function POST(request: Request) {
  if (!limiter.hit(clientIp(await headers()))) return new Response(null, { status: 204 });
  // Rejects by declared size and, if that is false, stops reading right at the limit.
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BYTES) {
    return new Response(null, { status: 413 });
  }
  const bytes = await readLimited(request, MAX_BYTES);
  if (!bytes) return new Response(null, { status: 413 });
  let body: unknown = null;
  try {
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return new Response(null, { status: 400 });
  }
  for (const { directive, blocked } of summarizeCspReport(body)) {
    console.warn(`csp: ${directive} would block ${blocked}`);
  }
  return new Response(null, { status: 204 });
}
