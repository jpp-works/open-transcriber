import "server-only";
import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@/generated/prisma/client";

// Shared counter for the limits per person or per email (code, password, recovery), in the
// RateLimit table so it holds across several instances of the app.

export type CountDb = Pick<PrismaClient, "$queryRaw" | "rateLimit">;

/**
 * Adds one and returns the count, in a single statement: simultaneous requests cannot overtake
 * each other. `lastRequest` stores the start of the window, so insisting during the lock does not
 * extend it. The window cannot exceed the longest `rateLimit` window in better-auth.ts (1 hour):
 * Better Auth deletes older rows than that from this table.
 */
export async function countInWindow(
  db: CountDb,
  key: string,
  windowMs: number,
  now: number,
): Promise<number> {
  const start = BigInt(now);
  const expired = BigInt(now - windowMs);
  const [row] = await db.$queryRaw<{ count: number }[]>`
    INSERT INTO "RateLimit" ("id", "key", "count", "lastRequest")
    VALUES (${randomUUID()}, ${key}, 1, ${start})
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN "RateLimit"."lastRequest" <= ${expired}
        THEN 1 ELSE "RateLimit"."count" + 1 END,
      "lastRequest" = CASE WHEN "RateLimit"."lastRequest" <= ${expired}
        THEN ${start} ELSE "RateLimit"."lastRequest" END
    RETURNING "count"`;
  return row!.count;
}
