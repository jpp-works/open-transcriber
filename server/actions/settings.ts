"use server";

import { randomUUID } from "node:crypto";
import {
  botSettingsSchema,
  companySettingsSchema,
  LOGO_MAX_BYTES,
  summarySettingsSchema,
} from "@/lib/schemas/settings";
import { ctxCan, type MemberCtx } from "@/server/auth/context";
import { getActionCtx } from "@/server/auth/session";
import { audit } from "@/server/data/audit";
import { forCompany } from "@/server/data/db";
import { fileStorage } from "@/server/storage";
import { companyPrefix } from "@/server/storage/keys";
import { scheduleCompanyEvents } from "./calendars";

// Admin › Assistant and integrations (how the assistant appears in meetings and the summary
// instructions) and Admin › Settings (name, logo, language and time zone). Admin only; every save
// goes into the activity log.

export type SettingsResult = { ok: true } | { ok: false; error: "invalidInput" | "forbidden" };

async function adminCtx(): Promise<MemberCtx | null> {
  const ctx = await getActionCtx();
  return ctx?.kind === "member" && ctxCan(ctx, "management.access") ? ctx : null;
}

async function saveSettings(ctx: MemberCtx, action: string, data: Record<string, unknown>) {
  const db = forCompany(ctx.companyId);
  await db.$transaction(async (tx) => {
    const before = await tx.companySettings.findUnique({ where: { companyId: ctx.companyId } });
    await tx.companySettings.upsert({
      where: { companyId: ctx.companyId },
      create: { companyId: ctx.companyId, ...data },
      update: data,
    });
    await audit(tx, ctx, {
      entityType: "CompanySettings",
      entityId: ctx.companyId,
      action,
      before: before
        ? (Object.fromEntries(
            Object.keys(data).map((k) => [k, (before as Record<string, unknown>)[k] ?? null]),
          ) as never)
        : undefined,
      after: data as never,
    });
  });
}

/** "Assistant in meetings": name, message, waiting room, join automatically. */
export async function saveBotSettingsAction(input: unknown): Promise<SettingsResult> {
  const ctx = await adminCtx();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = botSettingsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalidInput" };
  const before = await forCompany(ctx.companyId).companySettings.findUnique({
    where: { companyId: ctx.companyId },
  });
  await saveSettings(ctx, "settings.bot", {
    botName: parsed.data.botName,
    botJoinMessage: parsed.data.joinMessage,
    waitingRoomMinutes: parsed.data.waitingRoomMinutes,
    autoJoin: parsed.data.autoJoin,
  });
  // "Join automatically" was just turned on: future events get the assistant right away.
  if (parsed.data.autoJoin && before?.autoJoin === false) scheduleCompanyEvents(ctx.companyId);
  return { ok: true };
}

/** "Summary instructions": general instructions, sections and language. */
export async function saveSummarySettingsAction(input: unknown): Promise<SettingsResult> {
  const ctx = await adminCtx();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = summarySettingsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalidInput" };
  await saveSettings(ctx, "settings.summary", {
    summaryInstructions: parsed.data.instructions || null,
    summaryIncludeDecisions: parsed.data.includeDecisions,
    summaryIncludeTasks: parsed.data.includeTasks,
    summaryIncludeOpenPoints: parsed.data.includeOpenPoints,
    summaryLanguage: parsed.data.language === "same" ? null : parsed.data.language,
  });
  return { ok: true };
}

export type CompanySettingsError =
  "invalidInput" | "forbidden" | "logoType" | "logoSize" | "demoDisabled";

/** PNG or SVG by content (not by name or by the type the browser reports). */
function logoType(bytes: Uint8Array): "image/png" | "image/svg+xml" | null {
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (png.every((b, i) => bytes[i] === b)) return "image/png";
  const head = new TextDecoder().decode(bytes.slice(0, 1024)).replace(/^﻿/, "").trimStart();
  const start = head.replace(/^<\?xml[^>]*>\s*/, "").replace(/^(<!--[\s\S]*?-->\s*)*/, "");
  if (/^(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(start)) return "image/svg+xml";
  return null;
}

/**
 * "Save settings": saves everything at once, with the chosen logo (`logo` field) or its removal
 * (`removeLogo`). The values come as JSON in the `values` field. The old image is deleted from the
 * bucket after saving.
 */
export async function saveCompanySettingsAction(
  form: FormData,
): Promise<{ ok: true } | { ok: false; error: CompanySettingsError }> {
  const ctx = await adminCtx();
  if (!ctx) return { ok: false, error: "forbidden" };
  let raw: unknown;
  try {
    raw = JSON.parse(String(form.get("values") ?? ""));
  } catch {
    return { ok: false, error: "invalidInput" };
  }
  const parsed = companySettingsSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "invalidInput" };
  const values = parsed.data;

  const file = form.get("logo");
  // The demo stores no visitor files.
  if (ctx.isDemo && file instanceof File && file.size > 0) {
    return { ok: false, error: "demoDisabled" };
  }
  let upload: { bytes: Uint8Array; type: "image/png" | "image/svg+xml" } | null = null;
  if (file instanceof File && file.size > 0) {
    if (file.size > LOGO_MAX_BYTES) return { ok: false, error: "logoSize" };
    const bytes = new Uint8Array(await file.arrayBuffer());
    const type = logoType(bytes);
    if (!type) return { ok: false, error: "logoType" };
    upload = { bytes, type };
  }

  const db = forCompany(ctx.companyId);
  const company = await db.company.findFirstOrThrow({
    select: { name: true, showLogo: true, logoKey: true, defaultLocale: true, timeZone: true },
  });
  let logoKey = form.get("removeLogo") === "1" ? null : company.logoKey;
  if (upload) {
    logoKey = `${companyPrefix(ctx.companyId)}logo-${randomUUID()}.${upload.type === "image/png" ? "png" : "svg"}`;
    await fileStorage().put(logoKey, { body: upload.bytes, contentType: upload.type });
  }

  const next = {
    name: values.companyName,
    showLogo: values.showLogo,
    logoKey,
    defaultLocale: values.defaultLocale,
    timeZone: values.timeZone,
  };
  const changed = (Object.keys(next) as (keyof typeof next)[]).filter(
    (k) => next[k] !== company[k],
  );
  if (changed.length === 0) return { ok: true };
  await db.$transaction(async (tx) => {
    await tx.company.update({ where: { id: ctx.companyId }, data: next });
    await audit(tx, ctx, {
      entityType: "Company",
      entityId: ctx.companyId,
      action: "settings.company",
      before: Object.fromEntries(changed.map((k) => [k, company[k]])),
      after: Object.fromEntries(changed.map((k) => [k, next[k]])),
    });
  });
  if (company.logoKey && company.logoKey !== logoKey) {
    await fileStorage()
      .remove(company.logoKey)
      .catch((error) => console.error("Old logo not deleted from the bucket.", error));
  }
  return { ok: true };
}
