import { prisma } from "@/server/data/db";
import { readLimited } from "@/server/http/upload";
import { recallWebhookSecrets } from "@/server/integrations/recall";
import { verifyRecallSignature } from "@/server/integrations/recall/signature";
import type { RecallWebhook } from "@/server/integrations/recall/types";
import { dispatchRecallWebhook } from "@/server/recall-webhooks";

// Recall.ai webhooks (assistant status, transcript ready and calendars). Only accepts requests
// signed with the secret (RECALL_WEBHOOK_SECRET) and less than 5 minutes old. Each webhook counts
// once (webhook-id). Everything is handled before answering: on failure it answers 500 and
// Recall.ai retries (for 24 h), so every step can be repeated without doing harm.

const MAX_BODY_BYTES = 256 * 1024;

export async function POST(request: Request) {
  // The endpoint is public: rejects by declared size and, if that is false, stops reading at the
  // limit, before checking the signature.
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) {
    return new Response(null, { status: 413 });
  }
  const bytes = await readLimited(request, MAX_BODY_BYTES);
  if (!bytes) return new Response(null, { status: 413 });
  // Keep the BOM: the signature covers every byte received.
  const body = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);

  const check = verifyRecallSignature(request.headers, body, recallWebhookSecrets());
  if (check !== "ok") {
    console.warn(`Recall.ai webhook rejected: ${check}.`);
    return new Response(null, { status: check === "noSecret" ? 503 : 401 });
  }

  const id = request.headers.get("webhook-id") ?? request.headers.get("svix-id")!;
  if (await prisma.recallEvent.findUnique({ where: { id } })) {
    return Response.json({ ok: true, duplicate: true });
  }

  let webhook: RecallWebhook;
  try {
    webhook = JSON.parse(body) as RecallWebhook;
  } catch {
    return new Response(null, { status: 400 });
  }

  const result = await dispatchRecallWebhook(webhook);
  // The assistant is not stored yet (the webhook arrived first): let Recall.ai retry.
  if (result === "notYetLinked") return new Response(null, { status: 503 });

  await prisma.recallEvent
    .create({ data: { id, event: webhook.event, botId: webhook.data.bot?.id ?? null } })
    // Two identical requests at the same time: the second one finds the record already there; not
    // an error.
    .catch(() => {});
  return Response.json({ ok: true, result });
}
