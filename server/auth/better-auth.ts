import "server-only";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { APIError, createAuthMiddleware, getAuthoritativeSessionFromCtx } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { twoFactor } from "better-auth/plugins/two-factor";
import * as z from "zod";
import { PASSWORD_MIN_LENGTH } from "@/lib/schemas/auth";
import { isPasswordLeaked } from "@/server/integrations/pwned";
import { prisma } from "@/server/data/db";
import { sendEmail } from "@/server/email/send";
import { resetPasswordEmail, toLocale, verificationCodeEmail } from "@/server/email/templates";
import { afterResponse } from "./after-response";
import { clearCodeLimits, isCodeLocked, takeCodeAttempt, takeCodeSend } from "./code-attempts";
import { demoSessions } from "./demo-sessions";
import { clearLoginAttempts, takeLoginAttempt } from "./login-attempts";
import { isResetScreen, takeResetRequest } from "./reset-requests";
import { markShortPassword } from "./short-password";

// Authentication: email + password, mandatory 6-digit code by email (10 min), trust this computer
// for 30 days, recovery by a 1-hour link, 7-day sessions in the database.

/** Our own error codes, translated on the screens (Auth.errors.*). */
export const AUTH_ERRORS = {
  loginLocked: "LOGIN_LOCKED",
  accountDisabled: "ACCOUNT_DISABLED",
  companySuspended: "COMPANY_SUSPENDED",
  passwordLeaked: "PASSWORD_LEAKED",
  resetLimit: "RESET_LIMIT",
} as const;

const MINUTE = 60;

/** Per-IP limits off: only for the end-to-end tests and only on localhost. */
const ipRateLimitOff =
  process.env.AUTH_IP_RATE_LIMIT === "off" &&
  (process.env.BETTER_AUTH_URL ?? "").startsWith("http://localhost");
const DAY = 24 * 60 * MINUTE;

/** Who may not sign in: inactive account, company suspended or closing. */
async function assertCanSignIn(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { member: { include: { company: true } } },
  });
  if (!user) throw new APIError("UNAUTHORIZED");
  if (user.isDeveloper) return;
  const member = user.member;
  if (!member || member.status === "INACTIVE") {
    throw new APIError("FORBIDDEN", { code: AUTH_ERRORS.accountDisabled });
  }
  if (member.company.status === "SUSPENDED" || member.company.status === "CLOSING") {
    throw new APIError("FORBIDDEN", { code: AUTH_ERRORS.companySuspended });
  }
}

type HookCtx = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];

/**
 * Whose code it is: the person in the session and the one in the pending sign-in (signed cookie,
 * created only after the right password). Better Auth uses the session if there is one, otherwise
 * the cookie; both are counted, so nobody spends the attempts of an account of their own instead
 * of the other person's.
 */
async function codeOwners(ctx: HookCtx): Promise<string[]> {
  const session = await getAuthoritativeSessionFromCtx(ctx);
  const cookie = ctx.context.createAuthCookie("two_factor");
  const challenge = await ctx.getSignedCookie(cookie.name, ctx.context.secret);
  const pending = challenge
    ? await ctx.context.internalAdapter.findVerificationValue(challenge)
    : null;
  const owners = [session?.user.id, pending?.value].filter((id): id is string => Boolean(id));
  // If it cannot tell whose it is, it rejects: if the cookie is ever renamed, sign-in stops instead
  // of being left without a limit. This is the answer Better Auth already gives here.
  if (owners.length === 0) {
    throw new APIError("UNAUTHORIZED", { code: "INVALID_TWO_FACTOR_COOKIE" });
  }
  return [...new Set(owners)];
}

/** Longest possible email address (RFC 5321). */
const EMAIL_MAX_LENGTH = 254;

/**
 * The email in the request, to count by it. `null`: not an email, and Better Auth rejects it next
 * (the hooks run before it validates the request), so nothing is stored.
 */
function emailToCount(ctx: HookCtx): string | null {
  const email = (ctx.body as { email?: unknown } | undefined)?.email;
  if (typeof email === "string" && email.length > EMAIL_MAX_LENGTH) {
    throw new APIError("BAD_REQUEST");
  }
  return z.email().safeParse(email).data ?? null;
}

/** Sign-in was accepted (only the code is missing): the response carries the person. */
function signedIn(returned: unknown): boolean {
  return Boolean((returned as { user?: { id?: string } } | undefined)?.user?.id);
}

/**
 * The password is right: signed in, or was only stopped because the account or company is paused.
 * "No error" is not enough: a malformed request also comes through here, with another kind of
 * error, and would clear the count.
 */
function passwordWasRight(returned: unknown): boolean {
  if (signedIn(returned)) return true;
  const code = returned instanceof APIError ? returned.body?.code : undefined;
  return code === AUTH_ERRORS.accountDisabled || code === AUTH_ERRORS.companySuspended;
}

/** Per-person code limit (code-attempts.ts), on the screens and in direct requests. */
async function limitCode(ctx: HookCtx) {
  const sending = ctx.path === "/two-factor/send-otp";
  for (const userId of await codeOwners(ctx)) {
    // With no attempts left it does not send either: that code could no longer be used.
    const locked = sending
      ? await isCodeLocked(prisma, userId)
      : !(await takeCodeAttempt(prisma, userId));
    if (locked) throw new APIError("TOO_MANY_REQUESTS", { code: AUTH_ERRORS.loginLocked });
    if (sending && !(await takeCodeSend(prisma, userId))) throw new APIError("TOO_MANY_REQUESTS");
  }
}

export const auth = betterAuth({
  appName: "transcriber",
  baseURL: process.env.BETTER_AUTH_URL,
  secret: process.env.BETTER_AUTH_SECRET,
  trustedOrigins: process.env.BETTER_AUTH_TRUSTED_ORIGINS?.split(",").filter(Boolean),
  database: prismaAdapter(prisma, { provider: "postgresql" }),
  // The name can only be changed in Admin: it gives access to meetings (colleagues recognised by
  // name). The app does not use these paths. The emailed code is mandatory: with the password and
  // the session, the person (or whoever got hold of them) could turn it off in /two-factor/disable.
  disabledPaths: ["/update-user", "/change-email", "/two-factor/disable"],

  user: {
    additionalFields: {
      locale: { type: "string", defaultValue: "pt", input: false },
      isDeveloper: { type: "boolean", defaultValue: false, input: false },
      mustChangePassword: { type: "boolean", defaultValue: true, input: false },
    },
  },

  emailAndPassword: {
    enabled: true,
    // Accounts are created by the developer or the admin, never by public registration.
    disableSignUp: true,
    minPasswordLength: PASSWORD_MIN_LENGTH,
    resetPasswordTokenExpiresIn: 60 * MINUTE,
    revokeSessionsOnPasswordReset: true,
    // Sent after the response: if it waited for the send, the delay would say that the account
    // exists.
    sendResetPassword: ({ user, url }) =>
      afterResponse(async () => {
        try {
          const locale = toLocale((user as { locale?: string }).locale);
          await sendEmail(await resetPasswordEmail(user.email, locale, url));
        } catch (error) {
          console.error("[email] password recovery failed", error);
        }
      }),
    // Whoever sets the password through the link has chosen their own: no longer invited.
    onPasswordReset: async ({ user }) => {
      const member = await prisma.member.findUnique({ where: { userId: user.id } });
      await prisma.$transaction([
        prisma.user.update({
          where: { id: user.id },
          data: { mustChangePassword: false, emailVerified: true },
        }),
        prisma.member.updateMany({
          where: { userId: user.id, status: "INVITED" },
          data: { status: "ACTIVE" },
        }),
        prisma.auditLog.create({
          data: {
            companyId: member?.companyId ?? null,
            actorUserId: user.id,
            entityType: "User",
            entityId: user.id,
            action: "password.reset",
          },
        }),
        // Anyone signing in for the first time this way also takes the company out of "Being set
        // up".
        ...(member
          ? [
              prisma.company.updateMany({
                where: { id: member.companyId, status: "SETUP" },
                data: { status: "ACTIVE" },
              }),
            ]
          : []),
        // They proved the email is theirs: clears the sign-in locks and cancels pending sign-ins
        // made with the old password (trusted computers stay).
        clearCodeLimits(prisma, user.id),
        clearLoginAttempts(prisma, user.email),
        prisma.verification.deleteMany({
          where: { value: user.id, identifier: { startsWith: "2fa-" } },
        }),
      ]);
    },
  },

  advanced: {
    // Our own cookie names: on localhost cookies do not depend on the port, and another local app
    // may use Better Auth's defaults.
    cookiePrefix: "transcriber",
    // The requester's IP, for the per-IP limits. It must come from a proxy that puts it in
    // X-Real-IP and overwrites whatever the client sent; Railway's does so on every outside request
    // (docs.railway.com, "Public Networking"). Without this, everyone counted as a single IP.
    ipAddress: { ipAddressHeaders: ["x-real-ip"] },
  },

  session: {
    expiresIn: 7 * DAY,
    updateAge: DAY,
  },

  rateLimit: {
    // Only the end-to-end tests turn them off (every request comes from the same IP). The failed
    // sign-in limit per email (login-attempts.ts) is always on.
    enabled: !ipRateLimitOff,
    storage: "database",
    // General per-IP protection; the per-email limit is in login-attempts.ts.
    window: 60,
    max: 100,
    customRules: {
      "/sign-in/email": { window: 15 * MINUTE, max: 20 },
      // Per IP and only on direct requests; the per-person limit is in code-attempts.ts.
      "/two-factor/send-otp": { window: 10 * MINUTE, max: 4 },
      // One hour, and no less: it is the longest window of the per-email limits (window-count.ts).
      "/request-password-reset": { window: 60 * MINUTE, max: 5 },
    },
  },

  databaseHooks: {
    session: {
      create: {
        before: async (session) => {
          await assertCanSignIn(session.userId);
        },
        // The person's last sign-in: the company's last activity in the developer panel.
        after: async (session) => {
          await prisma.member.updateMany({
            where: { userId: session.userId },
            data: { lastSeenAt: new Date() },
          });
        },
      },
    },
  },

  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      // New password already leaked elsewhere: rejected (reset by link and change in the profile).
      if (ctx.path === "/reset-password" || ctx.path === "/change-password") {
        const next = (ctx.body as { newPassword?: unknown } | undefined)?.newPassword;
        if (typeof next === "string" && (await isPasswordLeaked(next))) {
          throw new APIError("BAD_REQUEST", { code: AUTH_ERRORS.passwordLeaked });
        }
        return;
      }
      if (ctx.path === "/two-factor/verify-otp" || ctx.path === "/two-factor/send-otp") {
        return limitCode(ctx);
      }
      if (ctx.path === "/request-password-reset") {
        const email = emailToCount(ctx);
        if (!email) return;
        if (!isResetScreen((ctx.body as { redirectTo?: unknown }).redirectTo)) {
          throw new APIError("BAD_REQUEST");
        }
        if (!(await takeResetRequest(prisma, email))) {
          throw new APIError("TOO_MANY_REQUESTS", { code: AUTH_ERRORS.resetLimit });
        }
        return;
      }
      if (ctx.path !== "/sign-in/email") return;
      const email = emailToCount(ctx);
      if (email && !(await takeLoginAttempt(prisma, email))) {
        throw new APIError("TOO_MANY_REQUESTS", { code: AUTH_ERRORS.loginLocked });
      }
    }),
    after: createAuthMiddleware(async (ctx) => {
      if (ctx.path === "/two-factor/verify-otp") {
        const verified = ctx.context.returned;
        const userId = (verified as { user?: { id?: string } } | undefined)?.user?.id;
        if (verified instanceof APIError || !userId) return;
        // Sign-in was already accepted: a failure while clearing must not spoil it.
        await clearCodeLimits(prisma, userId).catch((error) =>
          ctx.context.logger.error("Cleaning up the code limit failed", error),
        );
        return;
      }
      if (ctx.path !== "/sign-in/email") return;
      const email = (ctx.body as { email?: string } | undefined)?.email;
      if (!email) return;
      const returned = ctx.context.returned;
      if (passwordWasRight(returned)) {
        // The password was already accepted: a failure while clearing must not spoil sign-in.
        await clearLoginAttempts(prisma, email).catch((error) =>
          ctx.context.logger.error("Cleaning up the password limit failed", error),
        );
      }
      if (signedIn(returned)) {
        // Right password but from before the 12-character rule: they must choose another.
        const password = (ctx.body as { password?: unknown } | undefined)?.password;
        if (typeof password === "string") await markShortPassword(prisma, email, password);
      }
    }),
  },

  plugins: [
    twoFactor({
      issuer: "transcriber",
      // Email code only; no authenticator app or recovery codes.
      totpOptions: { disable: true },
      otpOptions: {
        period: 10,
        digits: 6,
        allowedAttempts: 5,
        storeOTP: "hashed",
        sendOTP: async ({ user, otp }) => {
          const locale = toLocale((user as { locale?: string }).locale);
          await sendEmail(await verificationCodeEmail(user.email, locale, otp));
        },
      },
      trustDeviceMaxAge: 30 * DAY,
      twoFactorCookieMaxAge: 10 * MINUTE,
    }),
    // Passwordless entry to the demo (only the server requests it).
    demoSessions(),
    // Must be last: writes the cookies when authentication runs in Server Actions.
    nextCookies(),
  ],
});

export type Auth = typeof auth;
