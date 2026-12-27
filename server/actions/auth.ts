"use server";

import { cookies, headers } from "next/headers";
import { getPathname, redirect } from "@/i18n/navigation";
import type { AppLocale, AppPathname } from "@/i18n/routing";
import { FLASH_COOKIE, FLASH_MAX_AGE, firstName, type Flash } from "@/lib/flash";
import { maskEmail } from "@/lib/format/email";
import {
  changePasswordSchema,
  newPasswordSchema,
  requestResetSchema,
  signInSchema,
  verifyCodeSchema,
} from "@/lib/schemas/auth";
import { auth } from "@/server/auth/better-auth";
import { CODE_HINT_COOKIE } from "@/server/auth/code-hint";
import { mergeCookies } from "@/server/auth/cookies";
import { loadCtxForUser } from "@/server/auth/context";
import { authErrorKey, type AuthErrorKey } from "@/server/auth/errors";
import { landingFor } from "@/server/auth/landing";
import { getCtx } from "@/server/auth/session";
import { mustChangeBecauseShort } from "@/server/auth/short-password";
import { prisma } from "@/server/data/db";
import { isPasswordLeaked } from "@/server/integrations/pwned";

export type AuthActionResult = {
  ok: false;
  error: AuthErrorKey | "invalidInput" | "passwordTooShort" | "passwordsDontMatch" | "demoDisabled";
};
export type ResendResult = { ok: true } | { ok: false; error: AuthErrorKey };
export type FormResult = { ok: true } | AuthActionResult;

/** Headers for a second call, with the cookies the first one has just set. */
function withNewCookies(request: Headers, response: Headers): Headers {
  const next = new Headers(request);
  next.set("cookie", mergeCookies(request.get("cookie"), response.getSetCookie()));
  return next;
}

/** Notice for the next page ("Signed in", "Signed out"). */
async function setFlash(flash: Flash) {
  (await cookies()).set(FLASH_COOKIE, JSON.stringify(flash), {
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: FLASH_MAX_AGE,
  });
}

/**
 * Session created: says where to go and in which language. The person's stored language wins
 * (avatar menu); the one from the sign-in screen is stored only on first access, when the person
 * has not chosen any yet.
 */
async function afterSignIn(
  userId: string,
  screenLocale: AppLocale,
): Promise<{ destination: AppPathname; locale: AppLocale }> {
  const current = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  const user = current.mustChangePassword
    ? await prisma.user.update({ where: { id: userId }, data: { locale: screenLocale } })
    : current;
  (await cookies()).delete(CODE_HINT_COOKIE);
  await setFlash({ kind: "signedIn", name: firstName(user.name) });
  const ctx = await loadCtxForUser(prisma, userId);
  return { destination: ctx ? landingFor(ctx) : "/sign-in", locale: ctx?.locale ?? screenLocale };
}

/**
 * Sign in: validates the password and, if a code is needed, sends it now and moves to the code
 * screen. On a trusted computer it goes straight in.
 */
export async function signInAction(locale: AppLocale, input: unknown): Promise<AuthActionResult> {
  const parsed = signInSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalidInput" };

  const requestHeaders = await headers();
  let destination: AppPathname;
  let target = locale;
  try {
    const { headers: responseHeaders, response } = await auth.api.signInEmail({
      body: parsed.data,
      headers: requestHeaders,
      returnHeaders: true,
    });

    if ("twoFactorRedirect" in response && response.twoFactorRedirect) {
      await auth.api.sendTwoFactorOTP({
        body: {},
        headers: withNewCookies(requestHeaders, responseHeaders),
      });
      (await cookies()).set(CODE_HINT_COOKIE, maskEmail(parsed.data.email), {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/",
        maxAge: 10 * 60,
      });
      destination = "/code";
    } else {
      ({ destination, locale: target } = await afterSignIn(
        (response as { user: { id: string } }).user.id,
        locale,
      ));
    }
  } catch (error) {
    return { ok: false, error: authErrorKey(error) };
  }
  // Outside the try: Next's redirect works by throwing its own exception.
  redirect({ href: destination, locale: target });
  return { ok: false, error: "generic" };
}

/** Verify the 6-digit code (and, if asked, trust this computer for 30 days). */
export async function verifyCodeAction(
  locale: AppLocale,
  input: unknown,
): Promise<AuthActionResult> {
  const parsed = verifyCodeSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalidInput" };

  let next: Awaited<ReturnType<typeof afterSignIn>>;
  try {
    const result = await auth.api.verifyTwoFactorOTP({
      body: { code: parsed.data.code, trustDevice: parsed.data.trustDevice },
      headers: await headers(),
    });
    next = await afterSignIn(result.user.id, locale);
  } catch (error) {
    return { ok: false, error: authErrorKey(error) };
  }
  redirect({ href: next.destination, locale: next.locale });
  return { ok: false, error: "generic" };
}

/** Resend the code (1 send + 3 resends in 10 minutes). */
export async function resendCodeAction(): Promise<ResendResult> {
  try {
    await auth.api.sendTwoFactorOTP({ body: {}, headers: await headers() });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: authErrorKey(error) };
  }
}

/**
 * First access: replaces the temporary password with one the person chooses. The account goes from
 * "Invitation sent" to "Active" and the activity log records it.
 */
export async function setFirstPasswordAction(
  locale: AppLocale,
  input: unknown,
): Promise<AuthActionResult> {
  const ctx = await getCtx();
  if (!ctx) redirect({ href: "/sign-in", locale });
  if (!ctx!.mustChangePassword) redirect({ href: landingFor(ctx!), locale });
  const session = ctx!;

  const parsed = newPasswordSchema.safeParse(input);
  if (!parsed.success) {
    const code = parsed.error.issues[0]?.message;
    return { ok: false, error: code === "passwordsDontMatch" ? code : "passwordTooShort" };
  }

  if (await isPasswordLeaked(parsed.data.password)) return { ok: false, error: "passwordLeaked" };

  const shortBefore = await mustChangeBecauseShort(prisma, session.userId);
  const authContext = await auth.$context;
  const hash = await authContext.password.hash(parsed.data.password);
  await authContext.internalAdapter.updatePassword(session.userId, hash);

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: session.userId },
      data: { mustChangePassword: false, emailVerified: true, locale },
    });
    if (session.kind === "member") {
      await tx.member.updateMany({
        where: { id: session.memberId, status: "INVITED" },
        data: { status: "ACTIVE" },
      });
      // The first admin to sign in takes the company out of "Being set up".
      await activateCompany(tx, session.companyId, session.userId);
    }
    await tx.auditLog.create({
      data: {
        companyId: session.kind === "member" ? session.companyId : null,
        actorUserId: session.userId,
        entityType: "User",
        entityId: session.userId,
        action: shortBefore ? "password.changed" : "password.firstSet",
        after: { mustChangePassword: false, status: "ACTIVE" },
      },
    });
  });

  // As in "Change password": the other sessions end, this one continues. The new password is
  // already stored: a failure here only goes to the log.
  try {
    await auth.api.revokeOtherSessions({ headers: await headers() });
  } catch (error) {
    console.error("[auth] could not end the other sessions", error);
  }

  redirect({ href: landingFor({ ...session, mustChangePassword: false }), locale });
  return { ok: false, error: "generic" };
}

/**
 * Request the link to set a new password. The answer is always the same, whether or not the
 * account exists (only the request limits give an error). The link returns to the screen in the
 * same language.
 */
export async function requestPasswordResetAction(
  locale: AppLocale,
  input: unknown,
): Promise<FormResult> {
  const parsed = requestResetSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalidInput" };
  try {
    await auth.api.requestPasswordReset({
      body: {
        email: parsed.data.email,
        redirectTo: getPathname({ href: "/reset-password", locale }),
      },
      headers: await headers(),
    });
  } catch (error) {
    const key = authErrorKey(error);
    // Any other error would reveal whether the account exists; only the request limit is reported.
    if (key === "resetLimit" || key === "tooManyRequests") return { ok: false, error: key };
  }
  return { ok: true };
}

/** Set the new password from the email link (single use, 1 hour). */
export async function resetPasswordAction(
  token: string,
  _locale: AppLocale,
  input: unknown,
): Promise<FormResult> {
  const parsed = newPasswordSchema.safeParse(input);
  if (!parsed.success) {
    const code = parsed.error.issues[0]?.message;
    return { ok: false, error: code === "passwordsDontMatch" ? code : "passwordTooShort" };
  }
  try {
    await auth.api.resetPassword({
      body: { newPassword: parsed.data.password, token },
      headers: await headers(),
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: authErrorKey(error) };
  }
}

/**
 * Change the password (avatar menu). Asks for the current one; the other sessions end and this one
 * continues. Recorded in the activity log, without the passwords.
 */
export async function changePasswordAction(input: unknown): Promise<FormResult> {
  const ctx = await getCtx();
  if (!ctx) return { ok: false, error: "generic" };
  const parsed = changePasswordSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalidInput" };
  // Passwords cannot be changed in the demo.
  if (ctx.kind === "member" && ctx.isDemo) return { ok: false, error: "demoDisabled" };

  try {
    const requestHeaders = await headers();
    // The other sessions end separately: changePassword's revokeOtherSessions creates a new session
    // and swaps the cookie, which makes Next redraw the page halfway.
    await auth.api.changePassword({
      body: { currentPassword: parsed.data.current, newPassword: parsed.data.password },
      headers: requestHeaders,
    });
    await auth.api.revokeOtherSessions({ headers: requestHeaders });
  } catch (error) {
    return { ok: false, error: authErrorKey(error) };
  }
  await prisma.auditLog.create({
    data: {
      companyId: ctx.kind === "member" ? ctx.companyId : null,
      actorUserId: ctx.userId,
      entityType: "User",
      entityId: ctx.userId,
      action: "password.changed",
    },
  });
  return { ok: true };
}

/** Sign out: ends the session and goes back to sign-in. */
export async function signOutAction(locale: AppLocale): Promise<void> {
  try {
    await auth.api.signOut({ headers: await headers() });
  } catch {
    // Without a session it is already "out"; go to sign-in anyway.
  }
  await setFlash({ kind: "signedOut" });
  redirect({ href: "/sign-in", locale });
}

/** A company being set up becomes active when someone in it sets their password. */
async function activateCompany(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  companyId: string,
  userId: string,
) {
  const activated = await tx.company.updateMany({
    where: { id: companyId, status: "SETUP" },
    data: { status: "ACTIVE" },
  });
  if (activated.count > 0) {
    await tx.auditLog.create({
      data: {
        companyId,
        actorUserId: userId,
        entityType: "Company",
        entityId: companyId,
        action: "company.activated",
        before: { status: "SETUP" },
        after: { status: "ACTIVE" },
      },
    });
  }
}
