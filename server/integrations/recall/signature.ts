import { createHmac, timingSafeEqual } from "node:crypto";

// Verification of Recall.ai webhooks (docs.recall.ai, "Authenticating requests from Recall.ai"):
// HMAC-SHA256 of "{id}.{timestamp}.{body}" with the secret (whsec_…, in base64), compared with each
// "v1,<signature>" in the header. Recall.ai does not check the time; here requests older than 5
// minutes are rejected, so a copied request is useless later. Accepts the new headers (webhook-*)
// and the old ones (svix-*), and several secrets (during a secret rotation, Recall.ai signs with
// both).

export const MAX_AGE_SECONDS = 5 * 60;

export type SignatureCheck = "ok" | "missingHeaders" | "stale" | "badSignature" | "noSecret";

type Headers = { get(name: string): string | null };

export function verifyRecallSignature(
  headers: Headers,
  rawBody: string,
  secrets: string[],
  now: Date = new Date(),
): SignatureCheck {
  const keys = secrets
    .map((s) => s.trim())
    .filter((s) => s.startsWith("whsec_"))
    .map((s) => Buffer.from(s.slice("whsec_".length), "base64"));
  if (keys.length === 0) return "noSecret";

  const id = headers.get("webhook-id") ?? headers.get("svix-id");
  const timestamp = headers.get("webhook-timestamp") ?? headers.get("svix-timestamp");
  const signature = headers.get("webhook-signature") ?? headers.get("svix-signature");
  if (!id || !timestamp || !signature) return "missingHeaders";

  const seconds = Number(timestamp);
  if (!Number.isFinite(seconds) || Math.abs(now.getTime() / 1000 - seconds) > MAX_AGE_SECONDS) {
    return "stale";
  }

  const signed = `${id}.${timestamp}.${rawBody}`;
  const received = signature
    .split(" ")
    .map((part) => part.split(","))
    .filter(([version, value]) => version === "v1" && value)
    .map(([, value]) => Buffer.from(value!, "base64"));

  for (const key of keys) {
    const expected = createHmac("sha256", key).update(signed).digest();
    if (received.some((r) => r.length === expected.length && timingSafeEqual(r, expected))) {
      return "ok";
    }
  }
  return "badSignature";
}

/** Signs like Recall.ai (for the tests and the simulated mode). */
export function signRecallPayload(secret: string, id: string, timestamp: number, body: string) {
  const key = Buffer.from(secret.slice("whsec_".length), "base64");
  const value = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64");
  return `v1,${value}`;
}
