import "server-only";
import { getLocale } from "next-intl/server";
import { redirect } from "@/i18n/navigation";
import type { DeveloperCtx, MemberCtx } from "./context";
import { landingFor } from "./landing";
import { ctxCan } from "./context";
import type { Capability } from "./permissions";
import { getCtx } from "./session";

// Full check of each area (proxy.ts only looks at the cookie). Without permission, the person goes
// to their home screen; without a valid session, to sign-in.

/** Company area. */
export async function requireMember(capability?: Capability): Promise<MemberCtx> {
  const [ctx, locale] = await Promise.all([getCtx(), getLocale()]);
  if (!ctx) redirect({ href: "/sign-in", locale });
  if (ctx!.mustChangePassword) redirect({ href: "/new-password", locale });
  if (ctx!.kind !== "member") redirect({ href: landingFor(ctx!), locale });
  const member = ctx as MemberCtx;
  if (capability && !ctxCan(member, capability)) redirect({ href: landingFor(member), locale });
  return member;
}

/** Platform panel. */
export async function requireDeveloper(): Promise<DeveloperCtx> {
  const [ctx, locale] = await Promise.all([getCtx(), getLocale()]);
  if (!ctx) redirect({ href: "/sign-in", locale });
  if (ctx!.kind !== "developer" || ctx!.mustChangePassword) {
    redirect({ href: landingFor(ctx!), locale });
  }
  return ctx as DeveloperCtx;
}
