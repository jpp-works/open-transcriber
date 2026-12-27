import "server-only";
import { HttpRecallClient, RECALL_EU_BASE_URL } from "./http";
import { SimulatedRecallClient } from "./simulated";
import type { RecallCalendarClient, RecallClient } from "./types";

// Which Recall.ai to use. RECALL_API_KEY set: the real one, in the EU region (or
// RECALL_API_BASE_URL). RECALL_MODE=simulated, or development without a key: the simulated one.
// Production without a key or RECALL_MODE=simulated: a clear error (it never simulates silently).

let client: (RecallClient & RecallCalendarClient) | null = null;
let simulated: SimulatedRecallClient | null = null;

export function recallMode(env: Record<string, string | undefined> = process.env) {
  if (env.RECALL_MODE === "simulated") return "simulated" as const;
  if (env.RECALL_API_KEY) return "real" as const;
  return env.NODE_ENV === "production" ? ("missing" as const) : ("simulated" as const);
}

/** The simulated Recall.ai (a single one, because it keeps the assistants' state in memory). */
function simulatedClient() {
  simulated ??= new SimulatedRecallClient({
    // Imported only when needed: status handling also uses this client.
    deliver: async (webhook) => {
      await (await import("@/server/recall-webhooks")).dispatchRecallWebhook(webhook);
    },
    stepMs: Number(process.env.RECALL_SIMULATED_STEP_MS) || undefined,
    recordMs: Number(process.env.RECALL_SIMULATED_RECORD_MS) || undefined,
  });
  return simulated;
}

/** Simulated assistants, recordings, transcripts, calendars and events have "sim-" ids. */
export const isSimulatedId = (id: unknown) => typeof id === "string" && id.startsWith("sim-");

/**
 * The real Recall.ai, with whatever belongs to the demo routed to the simulated one: each request
 * about a "sim-" id goes to the simulated one (nothing leaves the demo).
 */
function routed(real: RecallClient & RecallCalendarClient) {
  return new Proxy(real, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        const fake = simulatedClient() as unknown as Record<PropertyKey, unknown>;
        return isSimulatedId(args[0])
          ? (fake[property] as (...a: unknown[]) => unknown).apply(fake, args)
          : value.apply(target, args);
      };
    },
  });
}

/**
 * The Recall.ai client. `demo`: the one for a demo copy, always simulated (to create assistants
 * and calendars; the rest is routed by id).
 */
export function recallClient(
  options: { demo?: boolean } = {},
): RecallClient & RecallCalendarClient {
  if (options.demo) return simulatedClient();
  if (client) return client;
  const mode = recallMode();
  if (mode === "missing") {
    throw new Error(
      "RECALL_API_KEY (or RECALL_MODE=simulated) is missing from the app's variables.",
    );
  }
  client =
    mode === "real"
      ? routed(
          new HttpRecallClient(
            process.env.RECALL_API_KEY!,
            process.env.RECALL_API_BASE_URL || RECALL_EU_BASE_URL,
          ),
        )
      : simulatedClient();
  return client;
}

/** Calendars use the same client (the same Recall.ai account and region). */
export function recallCalendarClient(options: { demo?: boolean } = {}): RecallCalendarClient {
  return recallClient(options);
}

/** Only for the tests: use another client. */
export function setRecallClientForTests(next: (RecallClient & RecallCalendarClient) | null) {
  client = next;
}

/** The webhook secrets (several during rotation), separated by commas. */
export function recallWebhookSecrets() {
  return (process.env.RECALL_WEBHOOK_SECRET ?? "").split(",").filter(Boolean);
}
