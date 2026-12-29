"use client";

import { useEffect, useRef, useState } from "react";
import { BookOpen, Search, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { SegmentedControl } from "@/components/common/segmented-control";
import { ProjectContextSheet } from "@/components/project-context/context-sheet";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Link, useRouter } from "@/i18n/navigation";
import type { AppLocale } from "@/i18n/routing";
import { formatDueDay, formatTime } from "@/lib/format/dates";
import { cn } from "@/lib/utils";
import type { HistoryHit, HistoryMeeting, HistorySearchResult } from "@/server/data/history";
import { ZoneKicker } from "@/components/common/zone-kicker";

// History: filters in the URL (?q=, projeto=, periodo=, de=), the list by day and, with a word, the
// results with the excerpt and the word highlighted; each result opens the meeting at that point.

export type HistoryParams = {
  q: string;
  project: string;
  period: "7" | "30" | "tudo";
  whose: "todas" | "minhas" | "partilhadas";
};

const PLATFORM = { TEAMS: "Teams", GOOGLE_MEET: "Google Meet", ZOOM: "Zoom" } as const;
const MAX_HITS = 3;

const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

function clock(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
}

/** The text with the word highlighted (ignoring accents and case). */
function Marked({ text, query }: { text: string; query: string }) {
  const q = fold(query.trim());
  const folded = fold(text);
  if (!q || folded.length !== text.length) return <>{text}</>;
  const parts: React.ReactNode[] = [];
  let from = 0;
  for (let at = folded.indexOf(q); at !== -1; at = folded.indexOf(q, at + q.length)) {
    parts.push(text.slice(from, at));
    parts.push(
      <mark key={at} className="rounded-sm bg-status-tint px-0.5 font-semibold text-primary">
        {text.slice(at, at + q.length)}
      </mark>,
    );
    from = at + q.length;
  }
  parts.push(text.slice(from));
  return <>{parts}</>;
}

export function HistoryView({
  params,
  projects,
  meetings,
  results,
  timeZone,
  today,
  now,
  contextProjectId,
}: {
  params: HistoryParams;
  projects: { id: string; code: string; name: string }[];
  meetings: HistoryMeeting[];
  /** With a search: the results; without one, null. */
  results: HistorySearchResult[] | null;
  timeZone: string;
  today: string;
  /** Server time (minutes being recorded "so far"). */
  now: string;
  /** Filtered project whose context this person can open (admin or its PM); otherwise null. */
  contextProjectId: string | null;
}) {
  const t = useTranslations("History");
  const [contextOpen, setContextOpen] = useState(false);
  const router = useRouter();
  const [query, setQuery] = useState(params.q);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // The most recent filters (changing a filter and typing right after must not lose the filter,
  // even before the page comes back from the server).
  const latest = useRef(params);
  useEffect(() => {
    latest.current = params;
  }, [params]);
  const go = (next: Partial<HistoryParams>) => {
    const merged = { ...latest.current, ...next };
    latest.current = merged;
    const query: Record<string, string> = {};
    if (merged.q) query.q = merged.q;
    if (merged.project) query.projeto = merged.project;
    if (merged.period !== "7") query.periodo = merged.period;
    if (merged.whose !== "todas") query.de = merged.whose;
    router.replace({ pathname: "/history", query });
  };

  // The search runs while typing, without one request per letter.
  const onQuery = (value: string) => {
    setQuery(value);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => go({ q: value.trim() }), 350);
  };
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const hits = results?.reduce((n, r) => n + r.hits.length, 0) ?? 0;
  const empty = results ? results.length === 0 : meetings.length === 0;

  return (
    <div className="mx-auto flex w-full max-w-[1136px] flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <ZoneKicker zone="history" />
          <h1 className="text-display">{t("title")}</h1>
          <p className="text-muted-foreground">{t("subtitle")}</p>
        </div>
        <p className="text-[13px] text-muted-foreground" aria-live="polite">
          {results
            ? t("results", { hits, meetings: results.length })
            : t("meetings", { count: meetings.length })}
        </p>
      </div>

      <div
        data-tour="history-search"
        className="flex h-11 items-center gap-2 rounded-md border border-input bg-card px-3 focus-within:ring-3 focus-within:ring-ring/30"
      >
        <Search aria-hidden className="size-4 text-muted-foreground" strokeWidth={1.5} />
        <input
          type="search"
          value={query}
          onChange={(event) => onQuery(event.target.value)}
          aria-label={t("searchLabel")}
          placeholder={t("searchPlaceholder")}
          className="h-full flex-1 bg-transparent text-[15px] outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
        />
        {query && (
          <button
            type="button"
            onClick={() => {
              setQuery("");
              go({ q: "" });
            }}
            aria-label={t("clearSearch")}
            className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent"
          >
            <X aria-hidden className="size-4" strokeWidth={1.5} />
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2 max-md:w-full max-md:flex-wrap">
          <Select
            value={params.project || "all"}
            onValueChange={(v) => go({ project: v === "all" ? "" : v })}
          >
            <SelectTrigger
              aria-label={t("allProjects")}
              className="h-9 w-60 bg-card max-md:h-11 max-md:w-auto max-md:min-w-0 max-md:flex-1"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("allProjects")}</SelectItem>
              {projects.map((p) => (
                <SelectItem key={p.id} value={p.code}>
                  <span className="font-mono text-xs text-muted-foreground">{p.code}</span> {p.name}
                </SelectItem>
              ))}
              <SelectItem value="sem">{t("noProject")}</SelectItem>
            </SelectContent>
          </Select>
          {contextProjectId && (
            <Button
              type="button"
              variant="outline"
              className="h-9 gap-1.5 bg-card px-3 max-md:order-last max-md:h-11 max-md:w-full"
              onClick={() => setContextOpen(true)}
            >
              <BookOpen aria-hidden className="size-3.5" strokeWidth={1.5} />
              {t("projectContext")}
            </Button>
          )}
          <Select
            value={params.period}
            onValueChange={(v) => go({ period: v as HistoryParams["period"] })}
          >
            <SelectTrigger
              aria-label={t("period")}
              className="h-9 w-40 bg-card max-md:h-11 max-md:w-auto max-md:min-w-0 max-md:flex-1"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="7">{t("p7")}</SelectItem>
              <SelectItem value="30">{t("p30")}</SelectItem>
              <SelectItem value="tudo">{t("pAll")}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <SegmentedControl<HistoryParams["whose"]>
          label={t("whose")}
          value={params.whose}
          options={[
            { value: "todas", label: t("all") },
            { value: "minhas", label: t("mine") },
            { value: "partilhadas", label: t("shared") },
          ]}
          onChange={(whose) => go({ whose })}
          className="max-md:flex max-md:w-full"
        />
      </div>

      {empty ? (
        <div className="flex flex-col items-center gap-2 rounded-lg border bg-card shadow-card px-6 py-12 text-center">
          <p className="font-medium">
            {results ? t("emptySearch", { query: params.q }) : t("emptyList")}
          </p>
          <p className="text-sm text-muted-foreground">{t("emptyBody")}</p>
          <button
            type="button"
            onClick={() => {
              setQuery("");
              router.replace({ pathname: "/history", query: { periodo: "tudo" } });
            }}
            className="mt-1 text-sm font-medium text-primary hover:underline"
          >
            {t("reset")}
          </button>
        </div>
      ) : results ? (
        <Results results={results} query={params.q} timeZone={timeZone} today={today} />
      ) : (
        <Days meetings={meetings} timeZone={timeZone} today={today} now={now} />
      )}

      <p className="text-xs text-muted-foreground">{t("footNote")}</p>
      {contextProjectId && (
        <ProjectContextSheet
          key={contextProjectId}
          projectId={contextProjectId}
          open={contextOpen}
          onOpenChange={setContextOpen}
          timeZone={timeZone}
        />
      )}
    </div>
  );
}

/** "Today · Thu, 12 Nov", "Yesterday · …" or "Tue, 10 Nov". */
function useDayLabel(timeZone: string, today: string) {
  const t = useTranslations("History");
  const locale = useLocale() as AppLocale;
  return (iso: string) => {
    const date = new Date(iso);
    const day = new Intl.DateTimeFormat("en-CA", { timeZone }).format(date);
    // "Thu, 12 Nov", as in task due dates (with the year if it is not the current one).
    const label = formatDueDay(day, locale, today);
    const yesterday = new Date(`${today}T12:00:00Z`);
    yesterday.setUTCDate(yesterday.getUTCDate() - 1);
    if (day === today) return { key: day, label: `${t("today")} · ${label}` };
    if (day === yesterday.toISOString().slice(0, 10))
      return { key: day, label: `${t("yesterday")} · ${label}` };
    return { key: day, label };
  };
}

function Days({
  meetings,
  timeZone,
  today,
  now,
}: {
  meetings: HistoryMeeting[];
  timeZone: string;
  today: string;
  now: string;
}) {
  const t = useTranslations("History");
  const dayOf = useDayLabel(timeZone, today);
  const groups: { key: string; label: string; items: HistoryMeeting[] }[] = [];
  for (const m of meetings) {
    const { key, label } = dayOf(m.at);
    const group = groups.at(-1);
    if (group?.key === key) group.items.push(m);
    else groups.push({ key, label, items: [m] });
  }
  return (
    <div className="overflow-hidden rounded-lg border bg-card shadow-card">
      {groups.map((group, i) => (
        <section key={group.key} aria-label={group.label}>
          <div
            className={cn(
              "flex items-center justify-between bg-muted/50 px-5 py-2.5 text-[13px] max-md:px-4",
              i > 0 && "border-t",
            )}
          >
            <span className="font-semibold">{group.label}</span>
            <span className="text-muted-foreground">
              {t("meetings", { count: group.items.length })}
            </span>
          </div>
          <ul>
            {group.items.map((m) => (
              <MeetingRow key={m.id} meeting={m} timeZone={timeZone} now={now} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function MeetingRow({
  meeting,
  timeZone,
  now,
}: {
  meeting: HistoryMeeting;
  timeZone: string;
  now: string;
}) {
  const t = useTranslations("History");
  const reasons = useTranslations("Shell.notifications.reasons");
  const locale = useLocale() as AppLocale;
  const at = new Date(meeting.at);
  const meta = [
    PLATFORM[meeting.platform],
    meeting.participants > 0 ? t("participants", { count: meeting.participants }) : null,
  ].filter(Boolean);
  const minutesSoFar = Math.max(1, Math.round((Date.parse(now) - at.getTime()) / 60_000));

  return (
    <li className="border-t">
      <Link
        href={{ pathname: "/meetings/[id]", params: { id: meeting.id } }}
        data-testid="history-meeting"
        className="grid grid-cols-[80px_minmax(0,1fr)_auto] items-center gap-4 px-5 py-4 outline-none max-md:grid-cols-[52px_minmax(0,1fr)] max-md:items-start max-md:gap-x-3 max-md:gap-y-1.5 max-md:px-4 max-md:py-3.5 hover:bg-accent/40 focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:ring-inset"
      >
        <span className="flex flex-col">
          <span className="font-mono text-[13px]">{formatTime(at, locale, timeZone)}</span>
          <span className="text-xs text-muted-foreground">
            {meeting.status === "FAILED"
              ? "—"
              : meeting.recordedMinutes > 0
                ? `${meeting.recordedMinutes} min`
                : ""}
          </span>
        </span>
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate font-medium max-md:break-words max-md:whitespace-normal">
            {meeting.title}
          </span>
          <span className="flex flex-wrap items-center gap-x-1.5 text-[13px] text-muted-foreground">
            {meta.join(" · ")}
            <span aria-hidden className="max-md:hidden">
              ·
            </span>
            {meeting.project ? (
              <span className="max-md:w-full">
                <span className="font-mono text-xs">{meeting.project.code}</span>{" "}
                {meeting.project.name}
              </span>
            ) : (
              <span className="max-md:w-full">{t("noProject")}</span>
            )}
            {meeting.sharedBy && (
              <>
                <span aria-hidden className="max-md:hidden">
                  ·
                </span>
                <span className="max-md:w-full">{t("sharedBy", { name: meeting.sharedBy })}</span>
              </>
            )}
          </span>
          {meeting.status === "FAILED" && (
            <span className="text-[13px] text-destructive">
              {reasons((meeting.failureCode ?? "other") as "other", { minutes: 10 })}
            </span>
          )}
        </span>
        <span className="flex items-center gap-4 text-[13px] max-md:col-start-2 max-md:flex-wrap max-md:gap-y-1">
          {meeting.tasks && (
            <span className="text-muted-foreground">
              {t("tasksOpen", { open: meeting.tasks.open, total: meeting.tasks.total })}
            </span>
          )}
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden
              className={cn(
                "size-2 rounded-full",
                meeting.status === "READY" && "bg-success",
                meeting.status === "RECORDING" && "bg-recording",
                meeting.status === "PROCESSING" && "bg-primary",
                meeting.status === "FAILED" && "bg-destructive",
              )}
            />
            {t(`states.${meeting.status as "READY"}`)}
            {meeting.status === "RECORDING" && ` · ${t("recordingFor", { minutes: minutesSoFar })}`}
          </span>
        </span>
      </Link>
    </li>
  );
}

function Results({
  results,
  query,
  timeZone,
  today,
}: {
  results: HistorySearchResult[];
  query: string;
  timeZone: string;
  today: string;
}) {
  const t = useTranslations("History");
  const locale = useLocale() as AppLocale;
  const dayOf = useDayLabel(timeZone, today);
  return (
    <div className="overflow-hidden rounded-lg border bg-card shadow-card">
      {results.map((r, i) => (
        <section
          key={r.id}
          data-testid="history-result"
          aria-label={r.title}
          className={cn("flex flex-col gap-3 px-5 py-4 max-md:px-4", i > 0 && "border-t")}
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <Link
              href={{ pathname: "/meetings/[id]", params: { id: r.id } }}
              className="font-semibold hover:underline"
            >
              {r.title}
            </Link>
            <span className="text-[13px] text-muted-foreground">
              {dayOf(r.at).label} · {formatTime(new Date(r.at), locale, timeZone)} ·{" "}
              {r.project ? r.project.name : t("noProject")}
            </span>
          </div>
          <ul className="flex flex-col gap-2.5 pl-4 max-md:pl-0">
            {r.hits.slice(0, MAX_HITS).map((hit, k) => (
              <HitRow key={k} meetingId={r.id} hit={hit} query={query} />
            ))}
          </ul>
          {r.hits.length > MAX_HITS && (
            <Link
              href={{ pathname: "/meetings/[id]", params: { id: r.id } }}
              className="pl-4 text-[13px] font-medium text-primary hover:underline max-md:pl-0"
            >
              {t("more", { count: r.hits.length - MAX_HITS })}
            </Link>
          )}
        </section>
      ))}
    </div>
  );
}

function HitRow({ meetingId, hit, query }: { meetingId: string; hit: HistoryHit; query: string }) {
  const t = useTranslations("History");
  const href =
    hit.source === "transcript" && hit.startMs !== null
      ? {
          pathname: "/meetings/[id]" as const,
          params: { id: meetingId },
          query: { t: String(hit.startMs) },
        }
      : { pathname: "/meetings/[id]" as const, params: { id: meetingId } };
  return (
    <li>
      <Link
        href={href}
        data-testid="history-hit"
        className="group flex flex-col gap-0.5 rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/30"
      >
        <span className="text-xs text-muted-foreground">
          {hit.source === "summary" ? (
            t("sourceSummary")
          ) : hit.source === "title" ? (
            t("sourceTitle")
          ) : (
            <>
              {hit.speaker} ·{" "}
              <span className="font-mono text-primary">{clock(hit.startMs ?? 0)}</span>
            </>
          )}
        </span>
        <span className="text-[15px] leading-6 group-hover:underline">
          <Marked text={hit.text} query={query} />
        </span>
      </Link>
    </li>
  );
}
