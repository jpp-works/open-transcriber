"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { CompanyStatus } from "@/generated/prisma/client";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { AppLocale } from "@/i18n/routing";
import { formatDuration, formatLastSeen, formatLongDate } from "@/lib/format/dates";
import { cn } from "@/lib/utils";
import type { CompanyRow } from "@/server/data/companies";
import { CompanyActions } from "./company-actions";

// Developer panel: KPIs, search by company or admin, status filter and the companies table, with
// the "⋯" actions menu for each one.

const STATUSES: CompanyStatus[] = ["ACTIVE", "SETUP", "SUSPENDED", "CLOSING"];

const DOT: Record<CompanyStatus, string> = {
  ACTIVE: "bg-success",
  SETUP: "bg-warning",
  SUSPENDED: "bg-muted-foreground",
  CLOSING: "bg-destructive",
};

const iso = (date: Date) => date.toISOString().slice(0, 10);
const blocked = (status: CompanyStatus) => status === "SUSPENDED" || status === "CLOSING";

export function CompaniesTable({
  companies,
  now,
}: {
  companies: CompanyRow[];
  /** The app's "today" (APP_TODAY in development), for last activity. */
  now: Date;
}) {
  const t = useTranslations("Developer");
  const locale = useLocale() as AppLocale;
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<CompanyStatus | "all">("all");

  const q = query.trim().toLocaleLowerCase();
  const shown = companies.filter(
    (c) =>
      (status === "all" || c.status === status) &&
      (!q ||
        c.name.toLocaleLowerCase().includes(q) ||
        c.admin?.name.toLocaleLowerCase().includes(q) ||
        c.admin?.email.toLocaleLowerCase().includes(q)),
  );

  const active = companies.filter((c) => c.status === "ACTIVE");
  const kpis = [
    {
      label: t("kpi.active"),
      value: active.length,
      note: t("kpi.total", { count: companies.length }),
    },
    {
      label: t("kpi.users"),
      value: active.reduce((sum, c) => sum + c.activeUsers, 0),
      note: t("kpi.usersNote"),
    },
    {
      label: t("kpi.hours"),
      // Basis for the Recall.ai cost: every company, including those suspended this month.
      value: formatDuration(companies.reduce((sum, c) => sum + c.recordedMinutesThisMonth, 0)),
      note: t("kpi.hoursNote"),
    },
    {
      label: t("kpi.blocked"),
      value: companies.filter((c) => blocked(c.status)).length,
      note: t("kpi.blockedNote"),
    },
  ];

  const note = (c: CompanyRow) => {
    if (c.status === "SUSPENDED" && c.suspendedAt) {
      return t("notes.suspendedSince", { date: formatLongDate(iso(c.suspendedAt), locale) });
    }
    if (c.status === "CLOSING" && c.deletionScheduledAt) {
      return t("notes.deletion", { date: formatLongDate(iso(c.deletionScheduledAt), locale) });
    }
    if (c.status === "SETUP" && c.activeUsers === 0) return t("notes.notEntered");
    return null;
  };

  return (
    <>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-4">
        {kpis.map((k) => (
          <div
            key={k.label}
            role="group"
            aria-label={k.label}
            className="flex flex-col gap-2 rounded-lg border bg-card p-5"
          >
            <span className="text-muted-foreground">{k.label}</span>
            <span className="font-mono text-[32px] leading-[38px] font-semibold tabular-nums">
              {k.value}
            </span>
            <span className="text-xs text-muted-foreground">{k.note}</span>
          </div>
        ))}
      </div>

      <section aria-label={t("listLabel")} className="rounded-lg border bg-card">
        <div className="flex flex-wrap items-center gap-2 border-b px-5 py-3">
          <label htmlFor="companies-q" className="sr-only">
            {t("searchLabel")}
          </label>
          <Input
            id="companies-q"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("search")}
            className="w-[280px] max-w-full"
          />
          <Select value={status} onValueChange={(v) => setStatus(v as CompanyStatus | "all")}>
            <SelectTrigger aria-label={t("statusFilter")} className="w-52">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("statusAll")}</SelectItem>
              {STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {t(`statusFilterOptions.${s}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="relative overflow-x-auto">
          <table className="w-full min-w-[880px] border-collapse text-sm">
            <thead>
              <tr className="text-xs text-muted-foreground">
                <th scope="col" className="pt-3 pr-3 pb-2.5 pl-5 text-left font-medium">
                  {t("columns.company")}
                </th>
                <th scope="col" className="p-3 text-left font-medium">
                  {t("columns.status")}
                </th>
                <th scope="col" className="p-3 text-right font-medium">
                  {t("columns.users")}
                </th>
                <th scope="col" className="p-3 text-right font-medium">
                  {t("columns.hours")}
                </th>
                <th scope="col" className="p-3 text-left font-medium">
                  {t("columns.created")}
                </th>
                <th scope="col" className="p-3 text-left font-medium">
                  {t("columns.last")}
                </th>
                <th scope="col" className="w-14 py-3 pr-5 pl-3">
                  <span className="sr-only">{t("columns.actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((c) => {
                const extra = note(c);
                return (
                  <tr key={c.id} className="border-t" data-testid="company-row">
                    <th scope="row" className="py-3 pr-3 pl-5 text-left font-normal">
                      {/* Suspended or closing: the name in muted (lowering the opacity would
                          cost the secondary text its contrast). */}
                      <div
                        className={cn(
                          "flex flex-wrap items-center gap-2 font-medium",
                          blocked(c.status) && "text-muted-foreground",
                        )}
                      >
                        {c.name}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {c.admin
                          ? t("admin", { name: c.admin.name, email: c.admin.email })
                          : t("noAdmin")}
                      </div>
                    </th>
                    <td className="p-3">
                      <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                        <span aria-hidden className={cn("size-2 rounded-full", DOT[c.status])} />
                        {t(`status.${c.status}`)}
                      </span>
                      {extra && <div className="text-xs text-muted-foreground">{extra}</div>}
                    </td>
                    <td className="p-3 text-right">
                      <span className="font-mono font-medium tabular-nums">{c.activeUsers}</span>
                      {c.invites > 0 && (
                        <div className="text-xs whitespace-nowrap text-muted-foreground">
                          {t("invites", { count: c.invites })}
                        </div>
                      )}
                    </td>
                    <td className="p-3 text-right whitespace-nowrap">
                      <span className="font-mono font-medium tabular-nums">
                        {formatDuration(c.recordedMinutesThisMonth)}
                      </span>
                    </td>
                    <td className="p-3 whitespace-nowrap text-muted-foreground">
                      {formatLongDate(iso(c.createdAt), locale)}
                    </td>
                    <td className="p-3 whitespace-nowrap text-muted-foreground">
                      {c.lastSeenAt ? formatLastSeen(c.lastSeenAt, locale, now) : t("never")}
                    </td>
                    <td className="py-3 pr-5 pl-3 text-right">
                      <CompanyActions company={c} now={now} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {shown.length === 0 && (
          <p className="px-6 py-10 text-center text-muted-foreground">
            {/* With no companies at all there was no search. */}
            {t(companies.length === 0 ? "noCompaniesYet" : "noCompanies")}
          </p>
        )}
      </section>

      <p className="text-sm text-muted-foreground">{t("footnote")}</p>
    </>
  );
}
