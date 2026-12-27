import "server-only";
import type { PrismaClient } from "@/generated/prisma/client";
import { countInWindow, type CountDb } from "./window-count";

// Wrong password limit per email: 5 in 15 minutes, counted from the first error. Counts before
// checking the password, so simultaneous requests do not all get through. The right password or a
// new one by email clears the counter.

export const LOGIN_MAX_ATTEMPTS = 5;
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;

const keyOf = (email: string) => `login-failed:${email.trim().toLowerCase()}`;

/** Counts an attempt, before checking the password. `false`: no attempts left. */
export async function takeLoginAttempt(
  db: CountDb,
  email: string,
  now = Date.now(),
): Promise<boolean> {
  return (await countInWindow(db, keyOf(email), LOGIN_WINDOW_MS, now)) <= LOGIN_MAX_ATTEMPTS;
}

export function clearLoginAttempts(db: Pick<PrismaClient, "rateLimit">, email: string) {
  return db.rateLimit.deleteMany({ where: { key: keyOf(email) } });
}
