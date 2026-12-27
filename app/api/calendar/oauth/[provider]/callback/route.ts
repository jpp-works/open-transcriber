import type { CalendarPlatform } from "@/generated/prisma/client";
import { getAppCtx } from "@/server/auth/session";
import { connectCalendar } from "@/server/calendars/connect";
import { decodeState, exchangeCode, redirectUri } from "@/server/calendars/oauth";
import { oauthReturn } from "@/server/calendars/oauth-return";
import { calendarsSimulated, oauthClient } from "@/server/calendars/providers";
import { calendarDeps } from "@/server/calendars/runner";
import { audit } from "@/server/data/audit";
import { forCompany } from "@/server/data/db";

// OAuth return: checks that the state is ours and belongs to the same person, exchanges the code
// for the refresh token and connects the calendar in Recall.ai. Goes back to the Calendar (personal
// calendar) or to Admin (assistant account), with a connected or failed notice
// (server/calendars/oauth-return.ts).

const PLATFORMS: Record<string, CalendarPlatform> = { google: "GOOGLE", microsoft: "MICROSOFT" };

export async function GET(request: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  const platform = PLATFORMS[provider];
  const client = platform ? oauthClient(platform) : null;
  if (!platform || !client || calendarsSimulated()) return new Response(null, { status: 404 });

  const ctx = await getAppCtx();
  if (ctx?.kind !== "member") return new Response(null, { status: 401 });
  const url = new URL(request.url);
  const state = decodeState(url.searchParams.get("state") ?? "");
  if (
    !state ||
    state.memberId !== ctx.memberId ||
    state.companyId !== ctx.companyId ||
    state.platform !== platform
  ) {
    return new Response(null, { status: 400 });
  }

  const base = process.env.BETTER_AUTH_URL ?? "";
  const back = (ok: boolean) => oauthReturn(base, ctx.locale, state.kind, ok);

  const code = url.searchParams.get("code");
  if (!code) return back(false);
  try {
    const refreshToken = await exchangeCode(platform, client, redirectUri(provider), code);
    await connectCalendar(calendarDeps(), {
      companyId: ctx.companyId,
      memberId: state.kind === "personal" ? ctx.memberId : null,
      connectedById: ctx.memberId,
      platform,
      refreshToken,
      clientId: client.clientId,
      clientSecret: client.clientSecret,
      email: ctx.email,
    });
    await audit(forCompany(ctx.companyId), ctx, {
      entityType: "Calendar",
      entityId: ctx.memberId,
      action: state.kind === "personal" ? "calendar.connected" : "calendar.botAccount",
      after: { platform },
    });
    return back(true);
  } catch (error) {
    console.error(`Calendar ${platform}: could not connect.`, error);
    return back(false);
  }
}
