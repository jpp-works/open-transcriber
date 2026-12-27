"use server";

import * as z from "zod";
import { getActionCtx } from "@/server/auth/session";
import { forCompany } from "@/server/data/db";
import { markNotificationsRead } from "@/server/data/notifications";

// Bell: mark as read. Only the person's own notifications, in the session's company.

const idsSchema = z.union([z.literal("all"), z.array(z.string().min(1)).min(1).max(100)]);

export async function markNotificationsReadAction(ids: string[] | "all"): Promise<{ ok: boolean }> {
  const ctx = await getActionCtx();
  const parsed = idsSchema.safeParse(ids);
  if (!ctx || ctx.kind !== "member" || !parsed.success) return { ok: false };
  await markNotificationsRead(forCompany(ctx.companyId), ctx.memberId, parsed.data);
  return { ok: true };
}
