import "server-only";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { CalendarPlatform } from "@/generated/prisma/client";
import type { OAuthClient } from "./providers";

// OAuth of the calendar providers (Calendar V2: the app does the OAuth and gives the refresh token
// to Recall.ai). Only runs with an OAuth client in the variables (providers.ts). Endpoints and
// scopes from the Google and Microsoft documentation; not yet exercised against the real providers.

const PROVIDERS = {
  GOOGLE: {
    authorize: "https://accounts.google.com/o/oauth2/v2/auth",
    token: "https://oauth2.googleapis.com/token",
    scope:
      "https://www.googleapis.com/auth/calendar.events.readonly https://www.googleapis.com/auth/userinfo.email",
    extra: { access_type: "offline", prompt: "consent" },
  },
  MICROSOFT: {
    authorize: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    token: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    scope: "offline_access openid email https://graph.microsoft.com/Calendars.Read",
    extra: { prompt: "select_account" },
  },
} as const;

export type OAuthState = {
  companyId: string;
  memberId: string;
  /** personal: the person's calendar; invites: the assistant account (admin). */
  kind: "personal" | "invites";
  platform: CalendarPlatform;
  nonce: string;
  expiresAt: number;
};

const STATE_TTL_MS = 10 * 60_000;

/** Where the provider returns to (register this URL in the OAuth client). */
export function redirectUri(provider: "google" | "microsoft" | string) {
  return `${process.env.BETTER_AUTH_URL ?? ""}/api/calendar/oauth/${provider}/callback`;
}

function secret() {
  const value = process.env.BETTER_AUTH_SECRET;
  if (!value) throw new Error("BETTER_AUTH_SECRET is missing: it signs the OAuth state.");
  return value;
}

const sign = (payload: string) =>
  createHmac("sha256", secret()).update(payload).digest("base64url");

/** Signed state (comes back in the callback): who asked and what for; valid for 10 minutes. */
export function encodeState(state: Omit<OAuthState, "nonce" | "expiresAt">, now = Date.now()) {
  const payload = Buffer.from(
    JSON.stringify({ ...state, nonce: randomUUID(), expiresAt: now + STATE_TTL_MS }),
  ).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export function decodeState(value: string, now = Date.now()): OAuthState | null {
  const [payload, signature] = value.split(".");
  if (!payload || !signature) return null;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const state = JSON.parse(Buffer.from(payload, "base64url").toString()) as OAuthState;
    return state.expiresAt > now ? state : null;
  } catch {
    return null;
  }
}

export function authorizeUrl(
  platform: CalendarPlatform,
  client: OAuthClient,
  redirectUri: string,
  state: string,
) {
  const provider = PROVIDERS[platform];
  const query = new URLSearchParams({
    client_id: client.clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: provider.scope,
    state,
    ...provider.extra,
  });
  return `${provider.authorize}?${query}`;
}

/** Exchanges the code for the refresh token (what Recall.ai needs). */
export async function exchangeCode(
  platform: CalendarPlatform,
  client: OAuthClient,
  redirectUri: string,
  code: string,
): Promise<string> {
  const response = await fetch(PROVIDERS[platform].token, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: client.clientId,
      client_secret: client.clientSecret,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
      code,
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const body = (await response.json().catch(() => ({}))) as { refresh_token?: string };
  if (!response.ok || !body.refresh_token) {
    throw new Error(`OAuth ${platform}: no refresh token (${response.status}).`);
  }
  return body.refresh_token;
}
