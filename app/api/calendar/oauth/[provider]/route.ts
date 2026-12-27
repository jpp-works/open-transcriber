import type { CalendarPlatform } from "@/generated/prisma/client";
import { ctxCan } from "@/server/auth/context";
import { getAppCtx } from "@/server/auth/session";
import { authorizeUrl, encodeState, redirectUri } from "@/server/calendars/oauth";
import { calendarsSimulated, oauthClient } from "@/server/calendars/providers";

// Starts the OAuth flow for a calendar (Calendar V2): only with the real Recall.ai and with the
// provider's OAuth client configured (404 until then). kind=personal: the calendar of the signed-in
// person; kind=invites: the assistant account (admin only).

const PLATFORMS: Record<string, CalendarPlatform> = { google: "GOOGLE", microsoft: "MICROSOFT" };

export async function GET(request: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  const platform = PLATFORMS[provider];
  const client = platform ? oauthClient(platform) : null;
  if (!platform || !client || calendarsSimulated()) return new Response(null, { status: 404 });

  const ctx = await getAppCtx();
  if (ctx?.kind !== "member") return new Response(null, { status: 401 });
  const kind = new URL(request.url).searchParams.get("kind") === "invites" ? "invites" : "personal";
  if (kind === "invites" && !ctxCan(ctx, "management.access")) {
    return new Response(null, { status: 403 });
  }
  const state = encodeState({ companyId: ctx.companyId, memberId: ctx.memberId, kind, platform });
  return Response.redirect(authorizeUrl(platform, client, redirectUri(provider), state), 302);
}
