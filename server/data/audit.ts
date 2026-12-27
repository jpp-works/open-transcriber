import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import type { ScopedDb } from "./scoped";

// Change history: who, when, record, old and new value. Every write from the admin area goes
// through here.

type Tx = Parameters<Parameters<ScopedDb["$transaction"]>[0]>[0];

export type AuditEntry = {
  entityType: string;
  entityId: string;
  action: string;
  before?: Prisma.InputJsonValue;
  after?: Prisma.InputJsonValue;
};

export async function audit(
  db: ScopedDb | Tx,
  actor: { companyId: string; userId: string },
  entry: AuditEntry,
) {
  await db.auditLog.create({
    data: { companyId: actor.companyId, actorUserId: actor.userId, ...entry },
  });
}

/** Only the fields that changed, with the old and the new value. */
export function changes<T extends Record<string, unknown>>(before: T, after: Partial<T>) {
  const was: Record<string, unknown> = {};
  const now: Record<string, unknown> = {};
  for (const key of Object.keys(after) as (keyof T & string)[]) {
    const a = before[key];
    const b = after[key];
    if (b !== undefined && JSON.stringify(a) !== JSON.stringify(b)) {
      was[key] = a ?? null;
      now[key] = b ?? null;
    }
  }
  return {
    changed: Object.keys(now).length > 0,
    before: was as Prisma.InputJsonValue,
    after: now as Prisma.InputJsonValue,
  };
}
