import "server-only";
import { HttpSummaryClient } from "./http";
import { SimulatedSummaryClient } from "./simulated";
import type { BriefClient, SummaryClient } from "./types";

// Which Claude to use (as with Recall.ai). ANTHROPIC_API_KEY set: the real one, with the model from
// ANTHROPIC_MODEL. ANTHROPIC_MODE=simulated, or development without a key: the simulated one.
// Production without a key or ANTHROPIC_MODE=simulated: a clear error (it never simulates
// silently).

export const DEFAULT_ANTHROPIC_MODEL = "claude-sonnet-5-5";

let client: (SummaryClient & BriefClient) | null = null;
let simulated: (SummaryClient & BriefClient) | null = null;

export function anthropicMode(env: Record<string, string | undefined> = process.env) {
  if (env.ANTHROPIC_MODE === "simulated") return "simulated" as const;
  if (env.ANTHROPIC_API_KEY) return "real" as const;
  return env.NODE_ENV === "production" ? ("missing" as const) : ("simulated" as const);
}

/** Claude. `demo`: the one for a demo copy, always simulated (nothing leaves the app). */
export function summaryClient(options: { demo?: boolean } = {}): SummaryClient & BriefClient {
  if (options.demo) return (simulated ??= new SimulatedSummaryClient());
  if (client) return client;
  const mode = anthropicMode();
  if (mode === "missing") {
    throw new Error(
      "ANTHROPIC_API_KEY (or ANTHROPIC_MODE=simulated) is missing from the app's variables.",
    );
  }
  client =
    mode === "real"
      ? new HttpSummaryClient(
          process.env.ANTHROPIC_API_KEY!,
          process.env.ANTHROPIC_MODEL || DEFAULT_ANTHROPIC_MODEL,
        )
      : new SimulatedSummaryClient();
  return client;
}

/** Only for the tests: use another client. */
export function setSummaryClientForTests(next: (SummaryClient & BriefClient) | null) {
  client = next;
}

/** Claude for the project brief (the same as for the summaries). */
export const briefClient = (options: { demo?: boolean } = {}): BriefClient =>
  summaryClient(options);
