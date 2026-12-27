import { createHash, randomInt, randomUUID } from "node:crypto";
import type { PrismaClient } from "@/generated/prisma/client";

// Emailed code before the developer actions that take away or give back access to a company:
// suspend, reactivate and close. On top of the sign-in code: anyone who gets hold of an open
// developer session cannot do them without the email. One code per person (a new one cancels the
// previous), for one action and one company, 10 minutes, 5 wrong attempts and a single use. Stored
// hashed in the Verification table.

export const STEP_UP_ACTIONS = ["suspend", "reactivate", "close"] as const;
export type StepUpAction = (typeof STEP_UP_ACTIONS)[number];
export type StepUpCheck = "ok" | "wrongCode" | "noCode" | "tooManyAttempts";

export const STEP_UP_TTL_MS = 10 * 60 * 1000;
export const STEP_UP_MAX_ATTEMPTS = 5;

type Stored = { hash: string; action: StepUpAction; companyId: string; attempts: number };

const identifier = (userId: string) => `step-up-${userId}`;
const hashOf = (userId: string, code: string) =>
  createHash("sha256").update(`${userId}:${code}`).digest("hex");

/** Generates a new code (cancels the previous one) and returns it, to be emailed. */
export async function issueStepUpCode(
  db: PrismaClient,
  userId: string,
  action: StepUpAction,
  companyId: string,
  now = new Date(),
): Promise<string> {
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const stored: Stored = { hash: hashOf(userId, code), action, companyId, attempts: 0 };
  await db.verification.deleteMany({ where: { identifier: identifier(userId) } });
  await db.verification.create({
    data: {
      id: randomUUID(),
      identifier: identifier(userId),
      value: JSON.stringify(stored),
      expiresAt: new Date(now.getTime() + STEP_UP_TTL_MS),
    },
  });
  return code;
}

/**
 * Checks the code for this action and company. Right: spends it. Wrong: counts the attempt. No
 * valid code (none, expired, or requested for another action or company): "noCode".
 */
export async function checkStepUpCode(
  db: PrismaClient,
  userId: string,
  action: StepUpAction,
  companyId: string,
  code: string,
  now = new Date(),
): Promise<StepUpCheck> {
  const row = await db.verification.findFirst({ where: { identifier: identifier(userId) } });
  if (!row || row.expiresAt <= now) return "noCode";
  const stored = JSON.parse(row.value) as Stored;
  if (stored.action !== action || stored.companyId !== companyId) return "noCode";
  if (stored.attempts >= STEP_UP_MAX_ATTEMPTS) return "tooManyAttempts";
  if (stored.hash !== hashOf(userId, code.trim())) {
    const attempts = stored.attempts + 1;
    await db.verification.update({
      where: { id: row.id },
      data: { value: JSON.stringify({ ...stored, attempts }) },
    });
    return attempts >= STEP_UP_MAX_ATTEMPTS ? "tooManyAttempts" : "wrongCode";
  }
  await db.verification.delete({ where: { id: row.id } });
  return "ok";
}
