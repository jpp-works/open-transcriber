import { afterEach, describe, expect, it, vi } from "vitest";
import { HttpRecallClient } from "./http";
import { RecallError } from "./types";

describe("Recall.ai errors", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("a Recall.ai error does not carry its response in the message, only the number and the code", async () => {
    const resposta = JSON.stringify({
      code: "invalid_meeting_url",
      detail: "Reunião de Ana Silva em https://meet.google.com/abc-defg-hij",
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(resposta, { status: 400 })),
    );
    const client = new HttpRecallClient("chave-de-teste", "https://recall.exemplo");

    const erro = await client
      .createBot({
        meetingUrl: "https://meet.google.com/abc-defg-hij",
        metadata: { meetingId: "m1", companyId: "c1" },
      } as Parameters<HttpRecallClient["createBot"]>[0])
      .catch((e: unknown) => e);

    expect(erro).toBeInstanceOf(RecallError);
    const { message, status, code } = erro as RecallError;
    expect(message).toBe("Recall.ai POST /api/v1/bot/: 400 invalid_meeting_url");
    expect(status).toBe(400);
    expect(code).toBe("invalid_meeting_url");
    expect(message).not.toContain("Ana Silva");
    expect(message).not.toContain("meet.google.com");
  });
});
