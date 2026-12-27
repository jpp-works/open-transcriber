"use server";

import { headers } from "next/headers";
import { after } from "next/server";
import { redirect } from "@/i18n/navigation";
import type { AppLocale, AppPathname } from "@/i18n/routing";
import { auth } from "@/server/auth/better-auth";
import { loadCtxForUser } from "@/server/auth/context";
import { landingFor } from "@/server/auth/landing";
import { getActionCtx, getCtx } from "@/server/auth/session";
import { calendarDeps } from "@/server/calendars/runner";
import { prisma } from "@/server/data/db";
import {
  countDemoCopies,
  createDemoCopy,
  DEMO_MAX_COPIES,
  DEMO_ROLES,
  demoUserFor,
  removeExpiredDemoCopies,
  type DemoRole,
} from "@/server/demo/copies";
import { clientIp, demoEntryLimiter } from "@/server/demo/rate-limit";

// Demo: enter without signing in to a copy of the visitor's own, switch role ("View as") and leave
// for the real sign-in ("Sign in").

export type DemoResult = { ok: false; error: "demoFull" | "tooMany" | "generic" };

/** Session on an account of the copy; ends any existing one first (visitor or real account). */
async function signInAs(userId: string, locale: AppLocale): Promise<AppPathname> {
  const requestHeaders = await headers();
  try {
    await auth.api.signOut({ headers: requestHeaders });
  } catch {
    // No session: nothing to end.
  }
  await prisma.user.update({ where: { id: userId }, data: { locale } });
  await auth.api.signInDemoVisitor({ body: { userId }, headers: requestHeaders });
  const ctx = await loadCtxForUser(prisma, userId);
  return ctx ? landingFor(ctx) : "/sign-in";
}

/** /demo: a new copy of the example company, starting as admin, on the Calendar. */
export async function startDemoAction(locale: AppLocale): Promise<DemoResult> {
  const now = new Date();
  // Copies of people who have left are deleted after the response, without delaying the visitor.
  after(() => removeExpiredDemoCopies(prisma, new Date()));

  // Anyone who returns with the demo still open continues in their copy.
  const current = await getCtx();
  if (current?.kind === "member" && current.isDemo) {
    redirect({ href: landingFor(current), locale });
  }

  // 10 new copies per hour and per IP.
  if (!demoEntryLimiter.hit(clientIp(await headers()))) return { ok: false, error: "tooMany" };

  let destination: AppPathname;
  try {
    if ((await countDemoCopies(prisma, now)) >= DEMO_MAX_COPIES) {
      return { ok: false, error: "demoFull" };
    }
    const { adminUserId } = await createDemoCopy(prisma, now, calendarDeps({ demo: true }));
    destination = await signInAs(adminUserId, locale);
  } catch (error) {
    console.error("Demo: could not create the copy.", error);
    return { ok: false, error: "generic" };
  }
  redirect({ href: destination, locale });
  return { ok: false, error: "generic" };
}

/** "View as": switches to the person with that role in the same copy. */
export async function switchDemoRoleAction(locale: AppLocale, role: DemoRole): Promise<DemoResult> {
  if (!DEMO_ROLES.includes(role)) return { ok: false, error: "generic" };
  const ctx = await getActionCtx();
  if (ctx?.kind !== "member" || !ctx.isDemo) return { ok: false, error: "generic" };

  let destination: AppPathname;
  try {
    const userId = await demoUserFor(prisma, ctx.companyId, role);
    if (!userId) return { ok: false, error: "generic" };
    // The guided tour opens by itself only on entering the demo, not on every role switch; replayed
    // with "View tutorial".
    await prisma.user.updateMany({
      where: { member: { companyId: ctx.companyId }, tutorialSeenAt: null },
      data: { tutorialSeenAt: new Date() },
    });
    destination = await signInAs(userId, locale);
  } catch (error) {
    console.error("Demo: could not switch role.", error);
    return { ok: false, error: "generic" };
  }
  redirect({ href: destination, locale });
  return { ok: false, error: "generic" };
}

/** "Sign in" and "Exit demo": end the visit and open the real sign-in. */
export async function leaveDemoAction(locale: AppLocale): Promise<void> {
  try {
    await auth.api.signOut({ headers: await headers() });
  } catch {
    // No session: go to sign-in anyway.
  }
  redirect({ href: "/sign-in", locale });
}
