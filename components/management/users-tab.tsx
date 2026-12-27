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
// edit.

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
          className="w-[260px] max-w-full"
        />
        <Select value={access} onValueChange={(v) => setAccess(v as AccessRole | "all")}>
          <SelectTrigger aria-label={t("users.accessFilter")} className="w-[176px]">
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
          <SelectTrigger aria-label={t("users.statusFilter")} className="w-[176px]">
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
        <span className="text-xs text-muted-foreground" aria-live="polite">
          {t("users.count", { count: shown.length })}
        </span>
        <Button
          type="button"
          className="ml-auto h-9 gap-1.5 px-3.5"
          onClick={() => setEditing(null)}
        >
          <Plus aria-hidden className="size-4" strokeWidth={1.5} />
          {t("users.newUser")}
        </Button>
      </div>

      <div className="overflow-hidden rounded-lg border bg-card shadow-card">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="text-xs text-muted-foreground">
              <th scope="col" className="py-4 pr-3 pl-2.5 text-left font-medium">
                {t("users.columns.name")}
              </th>
              <th scope="col" className="p-3 text-left font-medium">
                {t("users.columns.access")}
              </th>
              <th scope="col" className="p-3 text-right font-medium">
                {t("users.columns.meetings")}
              </th>
              <th scope="col" className="p-3 text-left font-medium">
                {t("users.columns.status")}
              </th>
              <th scope="col" className="py-3 pr-5 pl-3">
                <span className="sr-only">{t("users.columns.actions")}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.map((m) => (
              <tr key={m.id} className="border-t" data-testid="member-row">
                <th scope="row" className="py-2.5 pr-3 pl-5 text-left font-normal">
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
                <td className="p-3">
                  <AccessBadge access={m.access} label={t(`access.${m.access}`)} />
                </td>
                <td className="p-3 text-right font-mono tabular-nums">{m.meetingsThisMonth}</td>
                <td className="p-3">
                  <StatusLabel status={m.status} label={t(`users.status.${m.status}`)} />
                </td>
                <td className="py-2.5 pr-5 pl-3 text-right">
                  <Button
                    type="button"
                    variant="outline"
                    className="h-8 px-3"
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
