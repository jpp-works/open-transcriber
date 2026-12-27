import type { Breadcrumb, ErrorEvent } from "@sentry/nextjs";
import { describe, expect, it } from "vitest";
import { scrubBreadcrumb, scrubEvent as scrubAny, scrubText } from "./sentry-scrub";

// The test events are written by hand, with only the fields that matter.
const scrubEvent = (event: object) => scrubAny(event as unknown as ErrorEvent);

const TOKEN = "Ab3dEf6hIj9kLm2nOp5qRs8t";

describe("filter before Sentry", () => {
  it("the password recovery code does not reach Sentry", () => {
    expect(
      scrubText(
        `https://transcriber.example.test/api/auth/reset-password/${TOKEN}?callbackURL=%2Fpt`,
      ),
    ).toBe("https://transcriber.example.test/api/auth/reset-password/[token]");
    expect(scrubText(`/pt/repor-password?token=${TOKEN}`)).toBe("/pt/repor-password");

    const event = scrubEvent({
      message: `Falhou /api/auth/reset-password/${TOKEN}`,
      transaction: `GET /api/auth/reset-password/${TOKEN}`,
      request: {
        url: `https://transcriber.example.test/pt/repor-password?token=${TOKEN}`,
        query_string: `token=${TOKEN}`,
      },
      contexts: { nextjs: { request_path: `/api/auth/reset-password/${TOKEN}` } },
      exception: {
        values: [{ type: "Error", value: `Falhou GET /pt/repor-password?token=${TOKEN}` }],
      },
      breadcrumbs: [
        {
          category: "navigation",
          data: { from: `/pt/repor-password?token=${TOKEN}`, to: "/pt/entrar" },
        },
        { category: "fetch", data: { url: `/api/auth/reset-password/${TOKEN}` } },
      ],
    });
    expect(JSON.stringify(event)).not.toContain(TOKEN);
    expect(event.request).not.toHaveProperty("query_string");
  });

  it("the calendar code does not reach Sentry", () => {
    const callback = "/api/calendar/oauth/google/callback?code=4%2F0AbCdEf&state=xyz789";
    const event = scrubEvent({
      request: { url: `https://transcriber.example.test${callback}` },
      contexts: { nextjs: { request_path: callback } },
      breadcrumbs: [{ category: "navigation", data: { to: callback } }],
    });
    const texto = JSON.stringify(event);
    expect(texto).not.toContain("4%2F0AbCdEf");
    expect(texto).not.toContain("xyz789");
  });

  it("emails in errors are replaced with [email]", () => {
    const event = scrubEvent({
      message: "Convite falhou para ana.silva+teste@exemplo.test",
      exception: { values: [{ type: "Error", value: "Já existe: rui@company.co.test" }] },
      breadcrumbs: [{ category: "fetch", message: "POST para joao@exemplo.test" }],
    });
    expect(event.message).toBe("Convite falhou para [email]");
    expect(event.exception?.values?.[0]?.value).toBe("Já existe: [email]");
    expect(event.breadcrumbs?.[0]?.message).toBe("POST para [email]");
  });

  it("a console message does not carry the raw error to Sentry", () => {
    const aviso = {
      category: "console",
      level: "error",
      message:
        'Recall.ai GET /bot/1: 400 {"meeting_url":"https://meet.google.com/abc","name":"Ana Silva"}',
      data: { arguments: ["Recall.ai", { name: "Ana Silva" }], logger: "console" },
    } as Breadcrumb;
    expect(scrubBreadcrumb(aviso)).toBeNull();

    const event = scrubEvent({
      breadcrumbs: [aviso, { category: "navigation", data: { to: "/pt/agenda" } }],
    });
    expect(JSON.stringify(event)).not.toContain("Ana Silva");
    expect(event.breadcrumbs).toEqual([{ category: "navigation", data: { to: "/pt/agenda" } }]);
  });

  it("clicks in the browser do not carry button text to Sentry", () => {
    const clique = {
      category: "ui.click",
      message: 'button[aria-label="Marcar como feita: Enviar proposta à Ana Silva"]',
    } as Breadcrumb;
    expect(scrubBreadcrumb(clique)).toBeNull();
    expect(
      scrubBreadcrumb({ category: "ui.input", message: "input.nome" } as Breadcrumb),
    ).toBeNull();

    const event = scrubEvent({ breadcrumbs: [clique] });
    expect(JSON.stringify(event)).not.toContain("Ana Silva");
  });

  it("who the person is, cookies and headers never go", () => {
    const event = scrubEvent({
      user: { id: "m1", email: "ana@exemplo.test", ip_address: "203.0.113.7" },
      request: {
        method: "GET",
        url: "https://transcriber.example.test/pt/agenda",
        cookies: { "better-auth.session_token": "SESSAO" },
        headers: { cookie: "SESSAO", "x-forwarded-for": "203.0.113.7" },
        data: { nota: "texto" },
      },
    });
    expect(event).toEqual({
      request: { method: "GET", url: "https://transcriber.example.test/pt/agenda" },
    });
  });

  it("a question mark in a sentence is not cut", () => {
    expect(scrubEvent({ message: "Tem a certeza? Sim." }).message).toBe("Tem a certeza? Sim.");
  });

  it("the rest of the error stays the same", () => {
    const event = scrubEvent({
      message: "Não foi possível gravar",
      transaction: "POST /pt/reunioes/[id]",
      level: "error",
      exception: { values: [{ type: "TypeError", value: "x is undefined" }] },
      request: { url: "https://transcriber.example.test/pt/historico?projeto=p1" },
    });
    expect(event).toEqual({
      message: "Não foi possível gravar",
      transaction: "POST /pt/reunioes/[id]",
      level: "error",
      exception: { values: [{ type: "TypeError", value: "x is undefined" }] },
      request: { url: "https://transcriber.example.test/pt/historico" },
    });
  });
});
