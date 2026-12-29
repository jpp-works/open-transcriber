"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { BookOpen, Pencil, Plus, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { SubmitButton } from "@/components/auth/auth-card";
import { showToast } from "@/components/shell/toaster";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useRouter } from "@/i18n/navigation";
import { initials } from "@/lib/format/initials";
import { cn } from "@/lib/utils";
import { saveProjectTeamAction } from "@/server/actions/projects";
import type { MemberRow, ProjectRow } from "@/server/data/management";
import { ProjectContextSheet } from "@/components/project-context/context-sheet";
import { ProjectSheet } from "./project-sheet";

// Admin › Projects: the list with search and "New project" on the left; on the right the chosen
// project, with its PMs and team. Changes to PMs and team only apply on "Save changes". Only a PM
// or admin can be PM; each person is either PM or on the team. Narrower than 1024 px the project goes
// below the list, and choosing one scrolls to it.

type Team = { pmIds: string[]; memberIds: string[] };
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

export function ProjectsTab({
  projects,
  people,
  selectedId,
  suggestedCode,
  timeZone,
}: {
  projects: ProjectRow[];
  /** The company's people (without the inactive ones) for PMs and team. */
  people: MemberRow[];
  selectedId: string | null;
  suggestedCode: string;
  /** Company time zone (dates of the project context). */
  timeZone: string;
}) {
  const t = useTranslations("Management.projects");
  const router = useRouter();
  const [query, setQuery] = useState("");
  // undefined: closed; null: new project; otherwise, the project being edited.
  const [form, setForm] = useState<ProjectRow | null | undefined>(undefined);
  const project = projects.find((p) => p.id === selectedId) ?? projects[0] ?? null;

  const q = query.trim().toLocaleLowerCase();
  const shown = projects.filter(
    (p) => !q || `${p.code} ${p.name} ${p.client ?? ""}`.toLocaleLowerCase().includes(q),
  );

  const detail = useRef<HTMLDivElement>(null);
  /** The chosen project, until its details are on screen. */
  const chosen = useRef<string | null>(null);
  const showDetail = () => {
    chosen.current = null;
    if (!window.matchMedia("(width < 64rem)").matches) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    detail.current?.scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" });
  };
  const projectId = project?.id;
  useEffect(() => {
    if (projectId && chosen.current === projectId) showDetail();
  }, [projectId]);

  const select = (id: string) => {
    chosen.current = id;
    if (id === projectId) return showDetail();
    router.replace(
      { pathname: "/management", query: { separador: "projetos", projeto: id } },
      {
        scroll: false,
      },
    );
  };

  return (
    <div className="grid grid-cols-[minmax(280px,340px)_1fr] items-start gap-6 max-lg:grid-cols-1">
      <section
        aria-label={t("listLabel")}
        className="overflow-hidden rounded-lg border bg-card shadow-card"
      >
        <div className="flex items-center gap-2 border-b p-3">
          <label htmlFor="projects-q" className="sr-only">
            {t("search")}
          </label>
          <Input
            id="projects-q"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("search")}
          />
          <Button
            type="button"
            variant="outline"
            className="size-9 shrink-0 p-0"
            aria-label={t("newProject")}
            title={t("newProject")}
            onClick={() => setForm(null)}
          >
            <Plus aria-hidden className="size-4" strokeWidth={1.5} />
          </Button>
        </div>
        {shown.length === 0 ? (
          <p className="px-4 py-8 text-center text-muted-foreground">
            {projects.length === 0 ? t("empty") : t("noMatch")}
          </p>
        ) : (
          <ul className="flex flex-col p-1.5">
            {shown.map((p) => {
              const current = p.id === project?.id;
              return (
                <li key={p.id}>
                  <button
                    type="button"
                    aria-current={current ? "true" : undefined}
                    onClick={() => select(p.id)}
                    className={cn(
                      "flex w-full flex-col items-start rounded-md px-3 py-2 text-left outline-none transition-colors duration-(--duration-fast) hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/30",
                      current && "bg-status-tint hover:bg-status-tint",
                    )}
                  >
                    <span className="font-mono text-xs text-muted-foreground">{p.code}</span>
                    <span className={cn("font-medium", current && "text-primary")}>{p.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {t("meta", {
                        client: p.client ? `${p.client} · ` : "",
                        count: p.meetings,
                      })}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {project && (
        <div ref={detail} className="min-w-0 scroll-mt-4">
          <ProjectDetail
            // Another project starts with no unsaved changes.
            key={project.id}
            project={project}
            people={people}
            timeZone={timeZone}
            onEdit={() => setForm(project)}
          />
        </div>
      )}

      <ProjectSheet
        open={form !== undefined}
        project={form ?? null}
        suggestedCode={suggestedCode}
        onOpenChange={(open) => !open && setForm(undefined)}
        onCreated={select}
      />
    </div>
  );
}

function ProjectDetail({
  project,
  people,
  timeZone,
  onEdit,
}: {
  project: ProjectRow;
  people: MemberRow[];
  timeZone: string;
  onEdit: () => void;
}) {
  const [contextOpen, setContextOpen] = useState(false);
  const t = useTranslations("Management.projects");
  const errors = useTranslations("Management.projects.errors");
  const router = useRouter();
  const saved: Team = { pmIds: project.pmIds, memberIds: project.memberIds };
  const [team, setTeam] = useState<Team>(saved);
  const [pending, startTransition] = useTransition();
  const dirty = !same(team.pmIds, saved.pmIds) || !same(team.memberIds, saved.memberIds);

  const byId = new Map(people.map((p) => [p.id, p]));
  const name = (id: string) => byId.get(id)?.name ?? "—";
  const taken = new Set([...team.pmIds, ...team.memberIds]);
  const pmOptions = people.filter((p) => p.access !== "USER" && !taken.has(p.id));
  const memberOptions = people.filter((p) => !taken.has(p.id));

  const save = () =>
    startTransition(async () => {
      const result = await saveProjectTeamAction({ projectId: project.id, ...team }).catch(() => ({
        ok: false as const,
        error: "generic" as const,
      }));
      if (!result.ok) {
        showToast("error", errors("title"), errors(result.error));
        return;
      }
      showToast("success", t("toasts.saved"));
      router.refresh();
    });

  return (
    <div className="flex flex-col gap-4">
      <section
        aria-label={t("details")}
        className="flex flex-col gap-4 rounded-lg border bg-card shadow-card p-5"
      >
        <div className="flex items-start justify-between gap-4 max-md:flex-col">
          <div>
            <div className="font-mono text-xs text-muted-foreground">{project.code}</div>
            <h2 className="text-lg font-semibold">{project.name}</h2>
            {project.client && <div className="text-muted-foreground">{project.client}</div>}
          </div>
          <div className="flex items-start gap-6 max-md:w-full max-md:flex-wrap max-md:items-center max-md:gap-2">
            <div className="text-right max-md:flex max-md:w-full max-md:items-baseline max-md:gap-2">
              <div className="text-xs text-muted-foreground">{t("meetings")}</div>
              <div className="font-mono text-lg font-medium tabular-nums">{project.meetings}</div>
            </div>
            <Button
              type="button"
              variant="outline"
              className="h-8 gap-1.5 px-3 max-md:h-10"
              onClick={() => setContextOpen(true)}
            >
              <BookOpen aria-hidden className="size-3.5" strokeWidth={1.5} />
              {t("context")}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="h-8 gap-1.5 px-3 max-md:h-10"
              onClick={onEdit}
            >
              <Pencil aria-hidden className="size-3.5" strokeWidth={1.5} />
              {t("edit")}
            </Button>
          </div>
        </div>

        <div className="flex flex-col gap-2 border-t pt-4">
          <div className="text-sm font-medium">{t("pms")}</div>
          <div className="flex flex-wrap items-center gap-2">
            {team.pmIds.map((id) => (
              <span
                key={id}
                className="inline-flex h-8 items-center gap-1 rounded-full bg-status-tint pr-1 pl-3 text-sm text-primary"
              >
                {name(id)}
                <button
                  type="button"
                  aria-label={t("removeLabel", { name: name(id) })}
                  onClick={() => setTeam((v) => ({ ...v, pmIds: v.pmIds.filter((x) => x !== id) }))}
                  className="inline-flex size-6 items-center justify-center rounded-full hover:bg-card/70"
                >
                  <X aria-hidden className="size-3.5" strokeWidth={1.5} />
                </button>
              </span>
            ))}
            {team.pmIds.length === 0 && (
              <span className="text-[13px] text-warning">{t("noPm")}</span>
            )}
            <AddPerson
              label={t("addPm")}
              options={pmOptions}
              onAdd={(id) => setTeam((v) => ({ ...v, pmIds: [...v.pmIds, id] }))}
            />
          </div>
        </div>
      </section>

      <section
        aria-label={t("team")}
        className="overflow-hidden rounded-lg border bg-card shadow-card"
      >
        <div className="flex items-start justify-between gap-4 border-b px-5 py-4 max-md:flex-col max-md:gap-3">
          <div>
            <h3 className="font-semibold">{t("team")}</h3>
            <div className="text-[13px] text-muted-foreground">{t("teamHelp")}</div>
          </div>
          <AddPerson
            label={t("addPerson")}
            options={memberOptions}
            onAdd={(id) => setTeam((v) => ({ ...v, memberIds: [...v.memberIds, id] }))}
          />
        </div>
        {team.memberIds.map((id) => {
          const person = byId.get(id);
          return (
            <div key={id} className="flex items-center gap-3 border-b px-5 py-2.5 last:border-b-0">
              <span
                aria-hidden
                className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-secondary text-xs font-semibold text-secondary-foreground"
              >
                {initials(name(id))}
              </span>
              <div className="min-w-0 flex-1">
                <div className="font-medium">{name(id)}</div>
                {person?.jobTitle && (
                  <div className="text-[13px] text-muted-foreground">{person.jobTitle}</div>
                )}
              </div>
              <Button
                type="button"
                variant="ghost"
                className="size-8 p-0"
                aria-label={t("removeLabel", { name: name(id) })}
                onClick={() =>
                  setTeam((v) => ({ ...v, memberIds: v.memberIds.filter((x) => x !== id) }))
                }
              >
                <X aria-hidden className="size-4" strokeWidth={1.5} />
              </Button>
            </div>
          );
        })}
        {team.memberIds.length === 0 && (
          <p className="px-5 py-6 text-[13px] text-muted-foreground">{t("noMembers")}</p>
        )}
      </section>

      <div className="flex items-center justify-end gap-3 max-md:flex-wrap">
        {dirty && (
          <>
            <span className="text-[13px] text-muted-foreground">{t("unsaved")}</span>
            <Button
              type="button"
              variant="ghost"
              className="h-10 px-3.5"
              disabled={pending}
              onClick={() => setTeam(saved)}
            >
              {t("discard")}
            </Button>
          </>
        )}
        <SubmitButton
          type="button"
          pending={pending}
          pendingLabel={t("saving")}
          disabled={!dirty}
          onClick={save}
          className="h-10 w-auto px-4.5"
        >
          {t("save")}
        </SubmitButton>
      </div>
      <ProjectContextSheet
        projectId={project.id}
        open={contextOpen}
        onOpenChange={setContextOpen}
        timeZone={timeZone}
      />
    </div>
  );
}

/** "+ Add …": choosing a person from the list adds them right away (only stored on save). */
function AddPerson({
  label,
  options,
  onAdd,
}: {
  label: string;
  options: MemberRow[];
  onAdd: (id: string) => void;
}) {
  return (
    <Select value="" onValueChange={onAdd} disabled={options.length === 0}>
      <SelectTrigger aria-label={label} className="h-8 w-auto gap-1.5 max-md:h-10">
        <SelectValue placeholder={`+ ${label}`} />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.id} value={o.id}>
            {o.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
