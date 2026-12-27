import type { PrismaClient } from "@/generated/prisma/client";

// Lifetime of the demo copies: deleted 2 hours after the last use. Kept apart from copies.ts so the
// session does not load the seed on every request.

/** Unused time until the copy is deleted. */
export const DEMO_IDLE_MS = 2 * 60 * 60 * 1000;
/**
 * The lifetime is only renewed when less than 1 h 55 min is left (at most one write every 5 min).
 */
const DEMO_TOUCH_MS = DEMO_IDLE_MS - 5 * 60 * 1000;

export const expiresAt = (now: Date) => new Date(now.getTime() + DEMO_IDLE_MS);

/** 2 more hours from now, if little is left; an expired copy does not come back. */
export function touchDemoCopy(db: PrismaClient, companyId: string, now: Date) {
  return db.company.updateMany({
    where: {
      id: companyId,
      isDemo: true,
      demoExpiresAt: { gt: now, lt: new Date(now.getTime() + DEMO_TOUCH_MS) },
    },
    data: { demoExpiresAt: expiresAt(now) },
  });
}
