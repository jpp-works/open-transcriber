import { describe, expect, it } from "vitest";
import { signRecallPayload, verifyRecallSignature } from "./signature";

const SECRET = `whsec_${Buffer.from("segredo-de-teste-com-32-bytes!!!").toString("base64")}`;
const OTHER = `whsec_${Buffer.from("outro-segredo-de-teste-32-bytes!").toString("base64")}`;
const NOW = new Date("2026-11-12T15:00:00Z");
const TS = Math.floor(NOW.getTime() / 1000);
const BODY = JSON.stringify({ event: "bot.done", data: { bot: { id: "b1" } } });

const headers = (values: Record<string, string>) => ({
  get: (name: string) => values[name] ?? null,
});
const signed = (body = BODY, ts = TS, secret = SECRET, prefix = "webhook") =>
  headers({
    [`${prefix}-id`]: "msg_1",
    [`${prefix}-timestamp`]: String(ts),
    [`${prefix}-signature`]: signRecallPayload(secret, "msg_1", ts, body),
  });

describe("Recall.ai webhook signature", () => {
  it("accepts a request signed with the secret, in the new headers and in the old ones", () => {
    expect(verifyRecallSignature(signed(), BODY, [SECRET], NOW)).toBe("ok");
    expect(verifyRecallSignature(signed(BODY, TS, SECRET, "svix"), BODY, [SECRET], NOW)).toBe("ok");
  });

  it("rejects a changed body, another secret or missing headers", () => {
    expect(verifyRecallSignature(signed(), BODY.replace("b1", "b2"), [SECRET], NOW)).toBe(
      "badSignature",
    );
    expect(verifyRecallSignature(signed(BODY, TS, OTHER), BODY, [SECRET], NOW)).toBe(
      "badSignature",
    );
    expect(verifyRecallSignature(headers({}), BODY, [SECRET], NOW)).toBe("missingHeaders");
  });

  it("rejects requests older than 5 minutes (or from the future)", () => {
    expect(verifyRecallSignature(signed(BODY, TS - 301), BODY, [SECRET], NOW)).toBe("stale");
    expect(verifyRecallSignature(signed(BODY, TS + 301), BODY, [SECRET], NOW)).toBe("stale");
    expect(verifyRecallSignature(signed(BODY, TS - 299), BODY, [SECRET], NOW)).toBe("ok");
  });

  it("during rotation accepts either secret; without a secret, rejects everything", () => {
    expect(verifyRecallSignature(signed(BODY, TS, OTHER), BODY, [SECRET, OTHER], NOW)).toBe("ok");
    expect(verifyRecallSignature(signed(), BODY, [], NOW)).toBe("noSecret");
    expect(verifyRecallSignature(signed(), BODY, ["sem-prefixo"], NOW)).toBe("noSecret");
  });

  it("a header with several signatures: one right one is enough", () => {
    const value = `v1,AAAA ${signRecallPayload(SECRET, "msg_1", TS, BODY)} v2,ignorada`;
    const h = headers({
      "webhook-id": "msg_1",
      "webhook-timestamp": String(TS),
      "webhook-signature": value,
    });
    expect(verifyRecallSignature(h, BODY, [SECRET], NOW)).toBe("ok");
  });
});
