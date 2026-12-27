"use client";

import { useTranslations } from "next-intl";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import type { ProjectOption, ProjectOptions, ProjectSharing } from "@/server/data/projects";

// "Project" before the meeting: when sending the assistant by link and on Calendar events. Shows
// only the projects this person can access, plus the current one. Below it, says what the choice
// changes: who gets to see the meeting and what the project's auto-sharing may send.

/** What each project in the list (and those of this week's meetings) does to the meeting. */
export type AgendaProjects = ProjectOptions & { sharing: Record<string, ProjectSharing> };

const NONE = "none"; // Select does not accept an option with an empty value.

export function ProjectSelect({
  id,
  value,
  current,
  options,
  disabled,
  className,
  onChange,
}: {
  id: string;
  /** Empty: no project. */
  value: string;
  /** The meeting's current project, shown even if it is not in this person's list. */
  current?: ProjectOption | null;
  options: ProjectOptions;
  disabled?: boolean;
  className?: string;
  onChange: (projectId: string) => void;
}) {
  const t = useTranslations("Agenda.project");
  const projects =
    current && !options.projects.some((p) => p.id === current.id)
      ? [current, ...options.projects]
      : options.projects;
  return (
    <Select
      value={value || NONE}
      onValueChange={(v) => onChange(v === NONE ? "" : v)}
      disabled={disabled}
    >
      <SelectTrigger
        id={id}
        aria-describedby={`${id}-help`}
        className={cn("w-full min-w-0", className)}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.none && <SelectItem value={NONE}>{t("none")}</SelectItem>}
        {projects.map((p) => (
          <SelectItem key={p.id} value={p.id}>
            <span className="font-mono text-xs text-muted-foreground">{p.code}</span> {p.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** The discreet notice below the selector: no project, or what this project shares. */
export function ProjectHelp({
  id,
  value,
  sharing,
}: {
  id: string;
  /** Empty: no project. */
  value: string;
  sharing: AgendaProjects["sharing"];
}) {
  const t = useTranslations("Agenda.project");
  const project = sharing[value];
  const lines: string[] = [];
  if (!value) lines.push(t("help"));
  if (project?.manager) lines.push(t("manager"));
  if (project?.colleagues || project?.externals) {
    const to = !project.externals ? "colleagues" : !project.colleagues ? "externals" : "both";
    lines.push(t("sharing", { to }));
    if (project.transcript) lines.push(t("transcript"));
  }
  // With nothing to say it is invisible but stays on the page: the selector points here.
  return (
    <p id={`${id}-help`} hidden={lines.length === 0} className="text-xs text-muted-foreground">
      {lines.join(" ")}
    </p>
  );
}
