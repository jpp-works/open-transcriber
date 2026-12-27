import "server-only";
import type { CalendarPlatform } from "@/generated/prisma/client";
import { recallMode } from "@/server/integrations/recall";

// Which calendar providers can be connected. With the simulated Recall.ai both connect right away,
// without OAuth (example calendars). With the real one, only those with an OAuth client in the
// app's variables: GOOGLE_CALENDAR_CLIENT_ID and GOOGLE_CALENDAR_CLIENT_SECRET (Google Cloud);
// MICROSOFT_CALENDAR_CLIENT_ID and MICROSOFT_CALENDAR_CLIENT_SECRET (Microsoft Entra).

export type OAuthClient = { clientId: string; clientSecret: string };

export function oauthClient(
  platform: CalendarPlatform,
  env: Record<string, string | undefined> = process.env,
): OAuthClient | null {
  const prefix = platform === "GOOGLE" ? "GOOGLE_CALENDAR" : "MICROSOFT_CALENDAR";
  const clientId = env[`${prefix}_CLIENT_ID`];
  const clientSecret = env[`${prefix}_CLIENT_SECRET`];
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

export function calendarsSimulated(env: Record<string, string | undefined> = process.env) {
  return recallMode(env) === "simulated";
}

/**
 * The providers that can be connected in this environment. In the demo (`demo`), both, with
 * simulated calendars.
 */
export function availableProviders(
  env: Record<string, string | undefined> = process.env,
  demo = false,
) {
  const simulated = demo || calendarsSimulated(env);
  return {
    GOOGLE: simulated || !!oauthClient("GOOGLE", env),
    MICROSOFT: simulated || !!oauthClient("MICROSOFT", env),
  } satisfies Record<CalendarPlatform, boolean>;
}
