import "server-only";
import { MAX_FILE_BYTES } from "@/server/documents/extract";

// File uploads through routes of their own (project documents and minutes template): requests from
// the app only and a body read up to the limit, even if the declared size is false.

/** The request came from a page of the app (not from another site). */
export function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host.split(",")[0]!.trim();
  } catch {
    return false;
  }
}

export const json = (body: unknown, status = 200) => Response.json(body, { status });

/** The file and the rest of the form (name, separators). */
export const MAX_BODY_BYTES = MAX_FILE_BYTES + 64 * 1024;

/** Reads the body up to `limit` bytes; null if it exceeds it (stops reading right there). */
export async function readLimited(request: Request, limit: number) {
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const body = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    body.set(chunk, at);
    at += chunk.byteLength;
  }
  return body;
}
