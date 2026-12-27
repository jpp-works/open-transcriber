import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signRecallPayload } from "@/server/integrations/recall/signature";

// The request body: the endpoint is public, so it is read only up to the limit, before checking the
// signature. The database and the webhook handling are mocked.

const mocks = vi.hoisted(() => ({ dispatch: vi.fn(), find: vi.fn(), create: vi.fn() }));
vi.mock("@/server/data/db", () => ({
  prisma: { recallEvent: { findUnique: mocks.find, create: mocks.create } },
}));
vi.mock("@/server/recall-webhooks", () => ({ dispatchRecallWebhook: mocks.dispatch }));

const { POST } = await import("./route");

const LIMIT = 256 * 1024;
const SECRET = `whsec_${Buffer.from("segredo-so-dos-testes").toString("base64")}`;
const URL_ = "https://app.example.test/api/webhooks/recall";

function signed(body: string, extra: Record<string, string> = {}) {
  const timestamp = Math.floor(Date.now() / 1000);
  return {
    "webhook-id": "msg_1",
    "webhook-timestamp": String(timestamp),
    "webhook-signature": signRecallPayload(SECRET, "msg_1", timestamp, body),
    ...extra,
  };
}

/** An endless body that counts how much was requested from it. */
function endless() {
  const chunk = new Uint8Array(64 * 1024);
  const state = { sent: 0, cancelled: false };
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        // Safety net: without the limit, the test fails instead of filling the memory.
        if (state.sent > 8 * 1024 * 1024) return controller.close();
        state.sent += chunk.length;
        controller.enqueue(chunk);
      },
      cancel() {
        state.cancelled = true;
      },
    },
    { highWaterMark: 0 },
  );
  return { stream, state };
}

const streaming = (stream: ReadableStream<Uint8Array>, headers: Record<string, string> = {}) =>
  new Request(URL_, { method: "POST", body: stream, headers, duplex: "half" } as RequestInit);

beforeEach(() => {
  vi.stubEnv("RECALL_WEBHOOK_SECRET", SECRET);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  mocks.dispatch.mockReset().mockResolvedValue("ok");
  mocks.find.mockReset().mockResolvedValue(null);
  mocks.create.mockReset().mockResolvedValue({});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("size of Recall.ai webhooks", () => {
  it("rejects a request that declares itself too large without reading the body", async () => {
    const { stream, state } = endless();
    const response = await POST(streaming(stream, { "content-length": String(LIMIT + 1) }));
    expect(response.status).toBe(413);
    expect(state.sent).toBe(0);
  });

  it("stops reading at the limit when the request does not declare its size", async () => {
    const { stream, state } = endless();
    const response = await POST(streaming(stream));
    expect(response.status).toBe(413);
    expect(state.sent).toBeLessThanOrEqual(LIMIT + 64 * 1024);
    expect(state.cancelled).toBe(true);
  });

  it("accepts a signed webhook with accents and exactly the size of the limit", async () => {
    const start = '{"event":"bot.done","data":{"nota":"Reunião às três';
    const end = '"}}';
    const room = LIMIT - Buffer.byteLength(start + end);
    const body = start + "a".repeat(room) + end;
    expect(Buffer.byteLength(body)).toBe(LIMIT);
    const response = await POST(new Request(URL_, { method: "POST", body, headers: signed(body) }));
    expect(response.status).toBe(200);
    expect(mocks.dispatch).toHaveBeenCalledWith(JSON.parse(body));
  });

  it("still rejects a webhook with a wrong signature", async () => {
    const response = await POST(
      new Request(URL_, { method: "POST", body: '{"event":"outro"}', headers: signed("{}") }),
    );
    expect(response.status).toBe(401);
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });
});
