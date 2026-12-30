"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import type { AccessRole } from "@/generated/prisma/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { initials } from "@/lib/format/initials";
import type { MemberRow, ProjectRow } from "@/server/data/management";
import { AccessBadge, StatusLabel } from "./access-badge";
import { MemberSheet } from "./member-sheet";

// Admin › Users: search, filters by access and status, the people table and the panel to create and
// edit. On a phone each row of the same table becomes a block; the explicit roles keep it a table for
// screen readers when CSS changes how it is displayed.

const ACCESS: AccessRole[] = ["ADMIN", "PM", "USER"];
type StatusFilter = "current" | "inactive" | "all";

export function UsersTab({
  members,
  projects,
  selfId,
}: {
  members: MemberRow[];
  projects: ProjectRow[];
  /** The signed-in person (cannot deactivate themselves). */
  selfId: string;
}) {
  const t = useTranslations("Management");
  const [query, setQuery] = useState("");
  const [access, setAccess] = useState<AccessRole | "all">("all");
  const [status, setStatus] = useState<StatusFilter>("current");
  // undefined: closed; null: new user; otherwise, the person being edited.
  const [editing, setEditing] = useState<MemberRow | null | undefined>(undefined);

  const q = query.trim().toLocaleLowerCase();
  const shown = members.filter(
    (m) =>
      (access === "all" || m.access === access) &&
      (status === "all" ||
        (status === "inactive" ? m.status === "INACTIVE" : m.status !== "INACTIVE")) &&
      (!q || m.name.toLocaleLowerCase().includes(q) || m.email.includes(q)),
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="users-q" className="sr-only">
          {t("users.search")}
        </label>
        <Input
          id="users-q"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("users.search")}
          className="w-[260px] max-w-full max-md:h-11 max-md:w-full"
        />
        <Select value={access} onValueChange={(v) => setAccess(v as AccessRole | "all")}>
          <SelectTrigger
            aria-label={t("users.accessFilter")}
            className="w-[176px] max-md:h-11 max-md:w-[calc(50%-4px)]"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("users.allAccess")}</SelectItem>
            {ACCESS.map((a) => (
              <SelectItem key={a} value={a}>
                {t(`access.${a}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={status} onValueChange={(v) => setStatus(v as StatusFilter)}>
          <SelectTrigger
            aria-label={t("users.statusFilter")}
            className="w-[176px] max-md:h-11 max-md:w-[calc(50%-4px)]"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(["current", "inactive", "all"] as const).map((s) => (
              <SelectItem key={s} value={s}>
                {t(`users.statusFilterOptions.${s}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span
          className="text-xs text-muted-foreground max-md:mr-auto max-md:pl-0.5"
          aria-live="polite"
        >
          {t("users.count", { count: shown.length })}
        </span>
        <Button
          type="button"
          className="ml-auto h-9 gap-1.5 px-3.5 max-md:h-11"
          onClick={() => setEditing(null)}
        >
          <Plus aria-hidden className="size-4" strokeWidth={1.5} />
          {t("users.newUser")}
        </Button>
      </div>

      <div className="overflow-hidden rounded-lg border bg-card shadow-card">
        <table role="table" className="w-full border-collapse text-sm max-md:block">
          <thead role="rowgroup" className="max-md:sr-only">
            <tr role="row" className="text-xs text-muted-foreground">
              <th
                role="columnheader"
                scope="col"
                className="py-4 pr-3 pl-2.5 text-left font-medium"
              >
                {t("users.columns.name")}
              </th>
              <th role="columnheader" scope="col" className="p-3 text-left font-medium">
                {t("users.columns.access")}
              </th>
              <th
                role="columnheader"
                scope="col"
                className="p-3 text-right font-medium lg:min-w-26"
              >
                {t("users.columns.meetings")}
              </th>
              <th role="columnheader" scope="col" className="p-3 text-left font-medium">
                {t("users.columns.status")}
              </th>
              <th role="columnheader" scope="col" className="py-3 pr-5 pl-3">
                <span className="sr-only">{t("users.columns.actions")}</span>
              </th>
            </tr>
          </thead>
          <tbody role="rowgroup" className="max-md:block">
            {shown.map((m) => (
              <tr
                key={m.id}
                role="row"
                className="border-t max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-4 max-md:gap-y-2 max-md:px-4 max-md:py-3.5 max-md:first:border-t-0"
                data-testid="member-row"
              >
                <th
                  role="rowheader"
                  // Narrower than 1280 px the column takes the width left over and the email is cut.
                  scope="row"
                  className="py-2.5 pr-3 pl-5 text-left font-normal md:max-xl:w-full md:max-xl:max-w-0 max-md:min-w-0 max-md:flex-[1_0_100%] max-md:p-0"
                >
                  <div className="flex items-center gap-3">
                    <span
                      aria-hidden
                      className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-secondary text-xs font-semibold text-secondary-foreground"
                    >
                      {initials(m.name)}
                    </span>
                    <div className="min-w-0">
                      <div className="font-medium">{m.name}</div>
                      <div className="truncate text-[13px] text-muted-foreground">
                        {m.jobTitle ? `${m.jobTitle} · ${m.email}` : m.email}
                      </div>
                    </div>
                  </div>
                </th>
                <td role="cell" className="p-3 max-md:p-0">
                  <AccessBadge access={m.access} label={t(`access.${m.access}`)} />
                </td>
                <td
                  role="cell"
                  data-label={t("users.columns.meetings")}
                  className="p-3 text-right font-mono tabular-nums max-md:order-last max-md:w-full max-md:p-0 max-md:text-left max-md:text-[13px] max-md:before:mr-2 max-md:before:font-sans max-md:before:text-muted-foreground max-md:before:content-[attr(data-label)]"
                >
                  {m.meetingsThisMonth}
                </td>
                <td role="cell" className="p-3 max-md:p-0">
                  <StatusLabel status={m.status} label={t(`users.status.${m.status}`)} />
                </td>
                <td role="cell" className="py-2.5 pr-5 pl-3 text-right max-md:ml-auto max-md:p-0">
                  <Button
                    type="button"
                    variant="outline"
                    className="h-8 px-3 max-md:h-10 max-md:px-4"
                    aria-label={t("users.editLabel", { name: m.name })}
                    onClick={() => setEditing(m)}
                  >
                    {t("users.edit")}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {shown.length === 0 && (
          <p className="border-t px-6 py-10 text-center text-muted-foreground">
            {t("users.empty")}
          </p>
        )}
      </div>
      <p className="text-[13px] text-muted-foreground">{t("users.accessHelp")}</p>

      <MemberSheet
        open={editing !== undefined}
        member={editing ?? null}
        projects={projects}
        selfId={selfId}
        aliases={editing ? (members.find((m) => m.id === editing.id)?.aliases ?? []) : null}
        onOpenChange={(open) => !open && setEditing(undefined)}
      />
    </div>
  );
}
