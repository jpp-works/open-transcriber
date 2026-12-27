import * as Sentry from "@sentry/nextjs";
import type { ErrorEvent } from "@sentry/nextjs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sentryOptions } from "./sentry";
import { scrubBreadcrumb, scrubEvent } from "./sentry-scrub";

const DSN = "https://key@o0.ingest.sentry.io/0";

describe("sentryOptions", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("is only active in production and with a DSN", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", DSN);
    expect(sentryOptions().enabled).toBe(true);
  });

  it("is off in production without a DSN", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "");
    expect(sentryOptions().enabled).toBe(false);
  });

  it("is off in development, even with a DSN", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", DSN);
    expect(sentryOptions().enabled).toBe(false);
  });

  // Asks Sentry itself what it is going to collect: Sentry 11 no longer reads sendDefaultPii, so
  // checking that option would pass even with everything being sent.
  it("never sends personal data (all of Sentry's collection turned off)", () => {
    const client = new Sentry.NodeClient({
      ...sentryOptions(),
      integrations: [],
      transport: Sentry.makeNodeTransport,
      stackParser: Sentry.defaultStackParser,
    });
    const recolha = client.getDataCollectionOptions();
    expect(recolha).toEqual({
      userInfo: false,
      cookies: false,
      httpHeaders: { request: false, response: false },
      httpBodies: [],
      urlQueryParams: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
      // The lines of code around the error (not personal data).
      frameContextLines: 5,
    });
  });

  it("only sends errors, without performance traces", () => {
    const options: Record<string, unknown> = sentryOptions();
    // Not even 0: with the value set, an outside request can turn tracing on.
    expect(options).not.toHaveProperty("tracesSampleRate");
    expect(options).not.toHaveProperty("tracesSampler");
    expect(options.beforeSend).toBe(scrubEvent);
    expect(options.beforeBreadcrumb).toBe(scrubBreadcrumb);
  });

  it("an error from a page carries no IP, cookies, headers, parameters or identity", async () => {
    // What would really go to Sentry: the transport keeps the payload instead of sending it.
    const enviados: string[] = [];
    const client = new Sentry.NodeClient({
      ...sentryOptions(),
      dsn: DSN,
      enabled: true,
      integrations: [Sentry.requestDataIntegration()],
      transport: (options) =>
        Sentry.createTransport(options, async (pedido) => {
          enviados.push(
            typeof pedido.body === "string" ? pedido.body : new TextDecoder().decode(pedido.body),
          );
          return { statusCode: 200 };
        }),
      stackParser: Sentry.defaultStackParser,
    });
    Sentry.setCurrentClient(client);
    client.init();
    Sentry.getIsolationScope().setUser({ id: "m1", email: "ana.silva@exemplo.test" });

    Sentry.captureRequestError(
      new Error("Falhou para ana.silva@exemplo.test"),
      {
        path: "/api/calendar/oauth/google/callback?code=SEGREDO123&state=ESTADO456",
        method: "GET",
        headers: {
          cookie: "better-auth.session_token=SESSAO789",
          "x-forwarded-for": "203.0.113.7",
          "user-agent": "Navegador de teste",
        },
      },
      {
        routerKind: "App Router",
        routePath: "/api/calendar/oauth/[provider]/callback",
        routeType: "route",
      },
    );
    await client.flush(2000);

    expect(enviados).toHaveLength(1);
    const texto = enviados[0];
    for (const segredo of [
      "SEGREDO123",
      "ESTADO456",
      "SESSAO789",
      "203.0.113.7",
      "ana.silva",
      "Navegador de teste",
    ]) {
      expect(texto).not.toContain(segredo);
    }
    // The error still arrives, so it can be fixed.
    const erro = JSON.parse(texto.split("\n")[2]) as ErrorEvent;
    expect(erro).not.toHaveProperty("user");
    expect(erro.exception?.values?.[0]?.value).toBe("Falhou para [email]");
    expect(erro.transaction).toBe("GET /api/calendar/oauth/[provider]/callback");
  });
});
