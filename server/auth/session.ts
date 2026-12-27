import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { after } from "next/server";
import { prisma } from "@/server/data/db";
import { touchDemoCopy } from "@/server/demo/expiry";
import { clientIp, demoActionLimiter } from "@/server/demo/rate-limit";
import { auth } from "./better-auth";
import { loadCtxForUser, type SessionCtx, usableCtx } from "./context";

/**
 * The session context of the current request (one read per request). Null without a valid session.
 * Reads the headers, so whoever uses it must be inside <Suspense>.
 */
export const getCtx = cache(async (): Promise<SessionCtx | null> => {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return null;
  const ctx = await loadCtxForUser(prisma, session.user.id);
  // Demo copy in use: 2 more hours until it is deleted (after the response).
  if (ctx?.kind === "member" && ctx.isDemo) {
    const companyId = ctx.companyId;
    after(() => touchDemoCopy(prisma, companyId, new Date()));
  }
  return ctx;
});

/** The context for an app route (export, calendars), with the usableCtx rule. */
export async function getAppCtx(): Promise<SessionCtx | null> {
  return usableCtx(await getCtx());
}

/**
 * The context for a Server Action, with the usableCtx rule. In the demo it counts towards the
 * limit of 60 actions per minute per IP; above that the action is rejected as if there were no
 * session.
 */
export async function getActionCtx(): Promise<SessionCtx | null> {
  const ctx = await getAppCtx();
  if (ctx?.kind === "member" && ctx.isDemo && !demoActionLimiter.hit(clientIp(await headers()))) {
    return null;
  }
  return ctx;
}
