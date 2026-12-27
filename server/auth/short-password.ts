import type { PrismaClient } from "@/generated/prisma/client";
import { PASSWORD_MIN_LENGTH } from "@/lib/schemas/auth";

// Passwords from before the 12-character rule: anyone signing in with a shorter one must choose
// another before using the app. The flag is set on the account (mustChangePassword) and in the
// activity log, on the server, at the moment the password is checked: it does not depend on the
// browser.

export const SHORT_PASSWORD_ACTION = "password.tooShort";

/** Right password but shorter than the rule: the account must now change it. */
export async function markShortPassword(
  db: PrismaClient,
  email: string,
  password: string,
): Promise<boolean> {
  if (password.length >= PASSWORD_MIN_LENGTH) return false;
  const user = await db.user.findUnique({
    where: { email: email.trim().toLowerCase() },
    include: { member: { select: { companyId: true } } },
  });
  if (!user || user.mustChangePassword) return false;
  await db.$transaction([
    db.user.update({ where: { id: user.id }, data: { mustChangePassword: true } }),
    db.auditLog.create({
      data: {
        companyId: user.member?.companyId ?? null,
        actorUserId: user.id,
        entityType: "User",
        entityId: user.id,
        action: SHORT_PASSWORD_ACTION,
        after: { mustChangePassword: true },
      },
    }),
  ]);
  return true;
}

/**
 * Must they change the password because it is short (and not because it is the first access)? The
 * person's last password record decides.
 */
export async function mustChangeBecauseShort(db: PrismaClient, userId: string): Promise<boolean> {
  const last = await db.auditLog.findFirst({
    where: {
      entityType: "User",
      entityId: userId,
      action: {
        in: [
          SHORT_PASSWORD_ACTION,
          "password.firstSet",
          "password.changed",
          "password.reset",
          "developer.passwordReset",
        ],
      },
    },
    orderBy: { at: "desc" },
    select: { action: true },
  });
  return last?.action === SHORT_PASSWORD_ACTION;
}
