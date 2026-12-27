import { APIError } from "better-auth/api";
import { AUTH_ERRORS } from "./better-auth";

/** Errors the sign-in screens know how to show (Auth.errors.*). */
export type AuthErrorKey =
  | "invalidCredentials"
  | "loginLocked"
  | "accountDisabled"
  | "companySuspended"
  | "tooManyRequests"
  | "invalidCode"
  | "codeExpired"
  | "invalidLink"
  | "currentPasswordWrong"
  | "passwordLeaked"
  | "resetLimit"
  | "generic";

/** Translates a Better Auth error into a message key. */
export function authErrorKey(error: unknown): AuthErrorKey {
  if (!(error instanceof APIError)) return "generic";
  const code = (error.body as { code?: string } | undefined)?.code;
  switch (code) {
    case "INVALID_EMAIL_OR_PASSWORD":
      return "invalidCredentials";
    case AUTH_ERRORS.loginLocked:
      return "loginLocked";
    case AUTH_ERRORS.accountDisabled:
      return "accountDisabled";
    case AUTH_ERRORS.companySuspended:
      return "companySuspended";
    case AUTH_ERRORS.passwordLeaked:
      return "passwordLeaked";
    case AUTH_ERRORS.resetLimit:
      return "resetLimit";
    case "INVALID_CODE":
      return "invalidCode";
    case "OTP_HAS_EXPIRED":
    case "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE":
    case "INVALID_TWO_FACTOR_COOKIE":
      return "codeExpired";
    case "INVALID_TOKEN":
      return "invalidLink";
    case "INVALID_PASSWORD":
      return "currentPasswordWrong";
    case "ACCOUNT_TEMPORARILY_LOCKED":
      return "tooManyRequests";
  }
  if (error.statusCode === 429) return "tooManyRequests";
  return "generic";
}
