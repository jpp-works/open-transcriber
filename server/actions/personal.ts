"use server";

import * as z from "zod";
import { getActionCtx } from "@/server/auth/session";
import { can } from "@/server/auth/permissions";
import { forCompany, prisma } from "@/server/data/db";
import { summaryClient } from "@/server/integrations/anthropic";
import { meetingAccess } from "@/server/meetings/access";
import { generatePersonalSummary } from "@/server/meetings/personal";

// "Generate my summary" / "Generate again": anyone who sees the meeting, including those it was
// shared with, provided they have access to the transcript (without it, "For me" would show what
// was not shared with them). Waits for Claude (tens of seconds).

export type PersonalResult =
  { ok: true } | { ok: false; error: "notFound" | "forbidden" | "failed" };

export async function generatePersonalSummaryAction(meetingId: unknown): Promise<PersonalResult> {
  const ctx = await getActionCtx();
  if (ctx?.kind !== "member") return { ok: false, error: "forbidden" };
  const id = z.string().min(1).safeParse(meetingId);
  if (!id.success) return { ok: false, error: "notFound" };
  const access = await meetingAccess(forCompany(ctx.companyId), ctx, id.data);
  if (!access) return { ok: false, error: "notFound" };
  const allowed =
    can(ctx, "meeting.personalSummary", {
      projectId: access.meeting.projectId,
      meeting: access.relation,
    }) &&
    access.parts.transcript &&
    access.meeting.status === "READY";
  if (!allowed) return { ok: false, error: "forbidden" };
  try {
    await generatePersonalSummary(
      { db: prisma, claude: summaryClient({ demo: ctx.isDemo }), now: () => new Date() },
      {
        companyId: ctx.companyId,
        memberId: ctx.memberId,
        meetingId: id.data,
        language: ctx.locale,
      },
    );
  } catch (error) {
    console.error(`Claude: could not generate "For me" for meeting ${id.data}.`, error);
    return { ok: false, error: "failed" };
  }
  return { ok: true };
}
