"use client";

import { useEffect, useOptimistic, useRef, useState, useTransition } from "react";
import { CalendarDays, MessageSquare, Plus, Search, Video } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { SegmentedControl } from "@/components/common/segmented-control";
import { Avatar } from "@/components/shell/avatar";
import { showToast } from "@/components/shell/toaster";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useRouter } from "@/i18n/navigation";
import type { AppLocale } from "@/i18n/routing";
import type { IsoDate } from "@/lib/dates";
import { usePhone } from "@/lib/use-phone";
import { dueState, formatDueDay, formatShortDate } from "@/lib/format/dates";
import { cn } from "@/lib/utils";
import { setTaskStatusAction } from "@/server/actions/tasks";
import type { BoardTask, TaskView } from "@/server/data/tasks";
import { TaskPanel, type TaskOptions } from "./task-panel";
import { ZoneKicker } from "@/components/common/zone-kicker";

// Tasks › board: To do · In progress · Done, with views, search and filters in the URL (?vista=,
// q=, projeto=, pessoa=). Drag a card to another column (or open the task and change its Status, by
// keyboard). "Done" keeps the 3 most recent and "Show more". On a phone, one column at a time and no
// dragging: the status changes in the open task.

type Status = BoardTask["status"];
const COLUMNS: Status[] = ["TODO", "DOING", "DONE"];
const DONE_SHOWN = 3;

export type BoardParams = { view: TaskView; q: string; project: string; person: string };
const VIEW_PARAM: Record<TaskView, string> = { mine: "minhas", byMe: "atribuidas", team: "equipa" };

export function TaskBoard({
  tasks,
  params,
  views,
  options,
  selfId,
  selfName,
  role,
  today,
  timeZone,
}: {
  tasks: BoardTask[];
  params: BoardParams;
  views: TaskView[];
  options: TaskOptions;
  selfId: string;
  selfName: string;
  role: "USER" | "PM" | "ADMIN";
  today: IsoDate;
  timeZone: string;
}) {
  const t = useTranslations("Tasks");
  const router = useRouter();
  const [panel, setPanel] = useState<{ open: boolean; task: BoardTask | null }>({
    open: false,
    task: null,
  });
  const [query, setQuery] = useState(params.q);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [moved, move] = useOptimistic(tasks, (all, change: { id: string; status: Status }) =>
    all.map((task) =>
      task.id === change.id
        ? {
            ...task,
            status: change.status,
            doneAt: change.status === "DONE" ? new Date().toISOString() : null,
          }
        : task,
    ),
  );
  const [, startTransition] = useTransition();
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<Status | null>(null);
  const [showAllDone, setShowAllDone] = useState(false);
  const phone = usePhone();
  /** The column on screen, on a phone. */
  const [column, setColumn] = useState<Status>("TODO");

  // The most recent filters (changing a filter and typing right after must not lose the filter,
  // even before the page comes back from the server).
  const latest = useRef(params);
  useEffect(() => {
    latest.current = params;
  }, [params]);
  const go = (next: Partial<BoardParams>) => {
    const merged = { ...latest.current, ...next };
    latest.current = merged;
    const query: Record<string, string> = {};
    if (merged.view !== "mine") query.vista = VIEW_PARAM[merged.view];
    if (merged.q) query.q = merged.q;
    if (merged.project) query.projeto = merged.project;
    if (merged.person && merged.view !== "mine") query.pessoa = merged.person;
    router.replace({ pathname: "/tasks", query });
  };
  const onQuery = (value: string) => {
    setQuery(value);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => go({ q: value.trim() }), 350);
  };

  const drop = (status: Status) => {
    const task = moved.find((x) => x.id === dragId);
    setDragId(null);
    setOver(null);
    if (!task || task.status === status) return;
    if (!task.canUpdate) {
      showToast("error", t("toasts.locked.title"), t("toasts.locked.description"));
      return;
    }
    startTransition(async () => {
      move({ id: task.id, status });
      const result = await setTaskStatusAction(task.id, status).catch(() => null);
      if (!result?.ok) {
        showToast("error", t("toasts.locked.title"), t("toasts.locked.description"));
        return;
      }
      showToast("success", t("toasts.moved", { column: t(`columns.${status}`) }));
      router.refresh();
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <ZoneKicker zone="tasks" />
          <h1 className="text-display">{t("title")}</h1>
          <p className="text-muted-foreground">{t("subtitle")}</p>
        </div>
        <Button
          type="button"
          className="h-10 gap-2 px-4 max-md:h-12 max-md:w-full max-md:text-[15px]"
          onClick={() => setPanel({ open: true, task: null })}
        >
          <Plus aria-hidden className="size-4" strokeWidth={1.5} />
          {t("newTask")}
        </Button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        {views.length > 1 ? (
          <SegmentedControl<TaskView>
            label={t("views.label")}
            value={params.view}
            options={views.map((v) => ({ value: v, label: t(`views.${v}`) }))}
            onChange={(view) => go({ view, person: "" })}
            className="max-md:flex max-md:w-full"
          />
        ) : (
          <span className="max-md:hidden" />
        )}
        <div className="flex flex-wrap gap-2 max-md:w-full">
          <div className="flex h-10 w-[220px] max-md:h-11 max-md:w-full items-center gap-2 rounded-md border border-input bg-card px-3 focus-within:ring-3 focus-within:ring-ring/30">
            <Search aria-hidden className="size-4 text-muted-foreground" strokeWidth={1.5} />
            <input
              type="search"
              value={query}
              onChange={(event) => onQuery(event.target.value)}
              aria-label={t("search")}
              placeholder={t("search")}
              className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            />
          </div>
          {params.view !== "mine" && (
            <Select
              value={params.person || "all"}
              onValueChange={(v) => go({ person: v === "all" ? "" : v })}
            >
              <SelectTrigger
                aria-label={t("allPeople")}
                className="h-10 w-48 bg-card max-md:h-11 max-md:w-auto max-md:min-w-0 max-md:flex-1"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("allPeople")}</SelectItem>
                {options.people.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Select
            value={params.project || "all"}
            onValueChange={(v) => go({ project: v === "all" ? "" : v })}
          >
            <SelectTrigger
              aria-label={t("project")}
              className="h-10 w-56 bg-card max-md:h-11 max-md:w-auto max-md:min-w-0 max-md:flex-1"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("allProjects")}</SelectItem>
              {options.projects.map((p) => (
                <SelectItem key={p.id} value={p.code}>
                  <span className="font-mono text-xs text-muted-foreground">{p.code}</span> {p.name}
                </SelectItem>
              ))}
              <SelectItem value="sem">{t("noProject")}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <SegmentedControl<Status>
        label={t("columnLabel")}
        value={column}
        options={COLUMNS.map((status) => ({
          value: status,
          label: `${t(`columns.${status}`)} · ${moved.filter((x) => x.status === status).length}`,
        }))}
        onChange={setColumn}
        className="flex w-full md:hidden"
      />

      <div
        data-tour="tasks-board"
        className="grid grid-cols-3 items-start gap-4 max-md:-mt-1 max-md:grid-cols-1"
      >
        {COLUMNS.map((status) => {
          let items = moved.filter((x) => x.status === status);
          // In "Done", most recent first; only the first 3 until "Show more".
          if (status === "DONE")
            items = [...items].sort((a, b) => (b.doneAt ?? "").localeCompare(a.doneAt ?? ""));
          const hidden =
            status === "DONE" && !showAllDone ? Math.max(0, items.length - DONE_SHOWN) : 0;
          const shown = hidden ? items.slice(0, DONE_SHOWN) : items;
          return (
            <section
              key={status}
              aria-labelledby={`col-${status}`}
              data-testid={`column-${status}`}
              onDragOver={(event) => {
                if (!dragId) return;
                event.preventDefault();
                if (over !== status) setOver(status);
              }}
              onDragLeave={() => setOver((current) => (current === status ? null : current))}
              onDrop={(event) => {
                event.preventDefault();
                drop(status);
              }}
              className={cn(
                "flex min-h-[120px] flex-col gap-2 rounded-lg bg-muted p-3 transition-shadow",
                over === status && "ring-2 ring-primary/40 ring-inset",
                status !== column && "max-md:hidden",
              )}
            >
              <h2
                id={`col-${status}`}
                className="flex items-center justify-between px-1 py-1 text-sm font-semibold max-md:sr-only"
              >
                <span className="inline-flex items-center gap-2">
                  <span
                    aria-hidden
                    className={cn(
                      "size-2 rounded-full",
                      status === "TODO" && "bg-muted-foreground",
                      status === "DOING" && "bg-warning",
                      status === "DONE" && "bg-success",
                    )}
                  />
                  {t(`columns.${status}`)}
                </span>
                <span className="font-mono text-xs font-normal text-muted-foreground">
                  {items.length}
                </span>
              </h2>
              {shown.map((task) => (
                <TaskCard
                  key={task.id}
                  task={task}
                  today={today}
                  timeZone={timeZone}
                  dragging={dragId === task.id}
                  canDrag={task.canUpdate && !phone}
                  onDragStart={() => setDragId(task.id)}
                  onDragEnd={() => {
                    setDragId(null);
                    setOver(null);
                  }}
                  onOpen={() => setPanel({ open: true, task })}
                />
              ))}
              {items.length === 0 && (
                <p className="px-1 py-6 text-center text-[13px] text-muted-foreground">
                  {over === status ? t("emptyDrop") : t("empty")}
                </p>
              )}
              {hidden > 0 && (
                <button
                  type="button"
                  onClick={() => setShowAllDone(true)}
                  className="rounded-md px-1 py-1.5 text-left text-[13px] font-medium text-primary hover:underline"
                >
                  {t("more", { count: hidden })}
                </button>
              )}
            </section>
          );
        })}
      </div>

      <p className="text-[13px] text-muted-foreground">
        {role === "USER" ? (
          <>
            <span className="max-md:hidden">{t("hintUser")}</span>
            <span className="md:hidden">{t("hintUserPhone")}</span>
          </>
        ) : (
          <>
            <span className="max-md:hidden">{t("hintEdit")}</span>
            <span className="md:hidden">{t("hintPhone")}</span>
          </>
        )}
      </p>

      <TaskPanel
        open={panel.open}
        onOpenChange={(open) => setPanel((current) => ({ ...current, open }))}
        task={panel.task}
        options={options}
        selfId={selfId}
        selfName={selfName}
        timeZone={timeZone}
      />
    </div>
  );
}

function TaskCard({
  task,
  today,
  timeZone,
  dragging,
  canDrag,
  onDragStart,
  onDragEnd,
  onOpen,
}: {
  task: BoardTask;
  today: IsoDate;
  timeZone: string;
  dragging: boolean;
  canDrag: boolean;
  onDragStart: () => void;
  onDragEnd: () => void;
  onOpen: () => void;
}) {
  const t = useTranslations("Tasks");
  const locale = useLocale() as AppLocale;
  const done = task.status === "DONE";
  const state = task.dueDate && !done ? dueState(task.dueDate, today) : null;
  const dueLabel = !task.dueDate
    ? t("noDue")
    : state === "today"
      ? t("today")
      : state === "tomorrow"
        ? t("tomorrow")
        : state === "overdue"
          ? t("overdue", { date: formatDueDay(task.dueDate, locale, today) })
          : formatDueDay(task.dueDate, locale, today);

  return (
    <article
      data-testid="task-card"
      draggable={canDrag}
      onDragStart={(event) => {
        event.dataTransfer.setData("text/plain", task.id);
        event.dataTransfer.effectAllowed = "move";
        onDragStart();
      }}
      onDragEnd={onDragEnd}
      className={cn(
        "flex flex-col rounded-md border bg-card shadow-xs transition-opacity",
        canDrag && "cursor-grab active:cursor-grabbing",
        dragging && "opacity-50",
      )}
    >
      <button
        type="button"
        onClick={onOpen}
        className="flex flex-col gap-1.5 rounded-t-md px-3 pt-3 pb-2.5 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/30"
      >
        <span className={cn("text-sm font-medium", done && "text-muted-foreground line-through")}>
          {task.text}
        </span>
        {task.notes && (
          <span className="flex items-start gap-1.5 text-xs text-muted-foreground">
            <MessageSquare aria-hidden className="mt-0.5 size-3 shrink-0" strokeWidth={1.5} />
            <span className="line-clamp-2">{task.notes}</span>
          </span>
        )}
        {task.mentionedName && (
          <span className="text-xs text-muted-foreground">
            {t("mentioned", { name: task.mentionedName })}
          </span>
        )}
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Video aria-hidden className="size-3 shrink-0" strokeWidth={1.5} />
          <span className="truncate">
            {task.meeting
              ? `${task.meeting.title} · ${formatShortDate(new Date(task.meeting.at), locale, new Date(), timeZone)}`
              : t("noMeeting")}
          </span>
        </span>
      </button>
      <div className="mx-3 flex items-center justify-between gap-2 border-t py-2.5 max-lg:flex-wrap max-lg:whitespace-nowrap">
        <span className="inline-flex items-center gap-2">
          <span title={task.owner.name}>
            <Avatar
              name={task.owner.name}
              className="size-6 bg-secondary text-[10px] text-primary"
            />
            <span className="sr-only">{task.owner.name}</span>
          </span>
          {task.project && (
            <span className="font-mono text-xs text-muted-foreground">{task.project.code}</span>
          )}
        </span>
        <span
          className={cn(
            "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs max-lg:ml-auto",
            state === "overdue"
              ? "bg-destructive/10 font-medium text-destructive"
              : state === "today" || state === "tomorrow"
                ? "font-medium text-warning"
                : "text-muted-foreground",
          )}
        >
          <CalendarDays aria-hidden className="size-3" strokeWidth={1.5} />
          {dueLabel}
        </span>
      </div>
    </article>
  );
}
