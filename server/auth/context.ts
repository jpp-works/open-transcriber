import type { PrismaClient } from "@/generated/prisma/client";
import { routing, type AppLocale } from "@/i18n/routing";
import { can, type Capability, type PermissionScope, type PermissionSubject } from "./permissions";

// Who is in the session, with what the permissions and screens need. Built on the server from the
// database; the client never sets it.

type Common = PermissionSubject & {
  userId: string;
  name: string;
  email: string;
  locale: AppLocale;
  mustChangePassword: boolean;
};

export type MemberCtx = Common & {
  kind: "member";
  role: "USER" | "PM" | "ADMIN";
  memberId: string;
  companyId: string;
  companyName: string;
  companyLogoKey: string | null;
  /** Logo in the top bar (Admin → Settings). */
  companyShowLogo: boolean;
  /** The company's time zone (IANA). */
  companyTimeZone: string;
  /** A visitor's demo copy: nothing leaves the app (blocked on the server). */
  isDemo: boolean;
};

export type DeveloperCtx = Common & {
  kind: "developer";
  role: "DEVELOPER";
  memberId: null;
};

export type SessionCtx = MemberCtx | DeveloperCtx;

const toLocale = (value: string): AppLocale =>
  (routing.locales as readonly string[]).includes(value)
    ? (value as AppLocale)
    : routing.defaultLocale;

/**
 * A user's context. Returns null if they may no longer be in the app: inactive account, company
 * suspended or closing (it may have changed after sign-in), or an expired demo copy.
 */
export async function loadCtxForUser(db: PrismaClient, userId: string): Promise<SessionCtx | null> {
  const user = await db.user.findUnique({
    where: { id: userId },
    include: {
      member: {
        include: {
          company: true,
          managedProjects: { select: { projectId: true } },
        },
      },
    },
  });
  if (!user) return null;

  const common = {
    userId: user.id,
    name: user.name,
    email: user.email,
    locale: toLocale(user.locale),
    mustChangePassword: user.mustChangePassword,
  };

  if (user.isDeveloper) {
    return {
      ...common,
      kind: "developer",
      role: "DEVELOPER",
      memberId: null,
      managedProjectIds: new Set(),
    };
  }

  const member = user.member;
  if (!member || member.status === "INACTIVE") return null;
  if (member.company.status === "SUSPENDED" || member.company.status === "CLOSING") return null;
  // Expired demo copy (not deleted yet): the visit is over.
  if (member.company.isDemo && (member.company.demoExpiresAt ?? new Date(0)) <= new Date()) {
    return null;
  }

  return {
    ...common,
    kind: "member",
    role: member.access,
    memberId: member.id,
    companyId: member.companyId,
    companyName: member.company.name,
    companyLogoKey: member.company.logoKey,
    companyShowLogo: member.company.showLogo,
    companyTimeZone: member.company.timeZone,
    isDemo: member.company.isDemo,
    managedProjectIds: new Set(member.managedProjects.map((p) => p.projectId)),
  };
}

/** Shortcut: `ctxCan(ctx, "finance.view", { projectId })`. */
export function ctxCan(ctx: SessionCtx, capability: Capability, scope?: PermissionScope) {
  return can(ctx, capability, scope);
}

/**
 * Anyone who must change their password (first access or a password shorter than the rule) can
 * only do that: the pages send them to "Set your password" (guards.ts) and, for the app's actions
 * and routes, it is as if they had no session.
 */
export function usableCtx(ctx: SessionCtx | null): SessionCtx | null {
  return ctx?.mustChangePassword ? null : ctx;
}
