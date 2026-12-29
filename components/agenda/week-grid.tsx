"use client";

import { useEffect, useId, useMemo, useOptimistic, useState, useTransition } from "react";
import {
  Bot,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  RefreshCw,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { showToast } from "@/components/shell/toaster";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { Link, useRouter } from "@/i18n/navigation";
import type { AppLocale } from "@/i18n/routing";
import { addDays, type IsoDate } from "@/lib/dates";
import { intlLocale } from "@/lib/format/locale";
import { formatTime } from "@/lib/format/dates";
import { usePhone } from "@/lib/use-phone";
import { cn } from "@/lib/utils";
import { cancelScheduledBotAction, sendBotToEventAction } from "@/server/actions/calendars";
import { setMeetingProjectAction } from "@/server/actions/share";
import type { AgendaItem, AgendaState } from "@/server/data/agenda";
import { ProjectHelp, ProjectSelect, type AgendaProjects } from "./project-select";

// Calendar › weekly grid: Monday to Friday, 84 px per hour from 08:00 (or earlier/later if there
// are events), in the company's time zone. Each event shows the assistant's status; without an
// assistant, "Send assistant"; scheduled, "Cancel assistant" (with confirmation) and the meeting's
// project. The current time line appears today. On a phone, one day at a time, in a list.

/** Projects this person can choose: in the meetings they sent and in the ones they only manage. */
type ProjectLists = { present: AgendaProjects; managed: AgendaProjects };

/** "Today" and the date picker tell the phone's day list which day to show. */
const PICK_DAY_EVENT = "transcriber:agenda-day";
const pickDay = (day: IsoDate) =>
  window.dispatchEvent(new CustomEvent<IsoDate>(PICK_DAY_EVENT, { detail: day }));

const HOUR_PX = 84;
const DEFAULT_START = 8;
const DEFAULT_END = 19;

/** Local time (in decimal hours) and day (YYYY-MM-DD) of an instant, in the time zone. */
function local(date: Date, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    })
      .formatToParts(date)
      .map((p) => [p.type, p.value]),
  );
  return {
    day: `${parts.year}-${parts.month}-${parts.day}`,
    hours: Number(parts.hour) + Number(parts.minute) / 60,
  };
}

const weekQuery = (monday: IsoDate) => ({
  pathname: "/calendar" as const,
  query: { semana: monday },
});

/** Bar above the grid: Today, previous and next week, choose the date. */
export function WeekToolbar({ monday, today }: { monday: IsoDate; today: IsoDate }) {
  const t = useTranslations("Agenda.grid");
  const locale = useLocale() as AppLocale;
  const [open, setOpen] = useState(false);
  const thisMonday = addDays(today, -((new Date(`${today}T12:00:00Z`).getUTCDay() || 7) - 1));
  const friday = addDays(monday, 4);
  const fmt = (day: IsoDate, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(intlLocale[locale], { timeZone: "UTC", ...options })
      .format(new Date(`${day}T12:00:00Z`))
      .replace(".", "");
  const sameMonth = monday.slice(0, 7) === friday.slice(0, 7);
  const label = sameMonth
    ? `${fmt(monday, { day: "numeric" })} – ${fmt(friday, { day: "numeric" })} ${fmt(friday, { month: "short" })} ${friday.slice(0, 4)}`
    : `${fmt(monday, { day: "numeric" })} ${fmt(monday, { month: "short" })} – ${fmt(friday, { day: "numeric" })} ${fmt(friday, { month: "short" })} ${friday.slice(0, 4)}`;

  return (
    // On a phone: "Today" goes up, next to the title, and the arrows sit on each side of the week.
    <div className="relative flex items-center gap-2">
      <Link
        href={weekQuery(thisMonday)}
        onClick={() => pickDay(today)}
        className={cn(
          buttonVariants({ variant: "outline" }),
          "h-9 px-3 max-md:absolute max-md:right-0 max-md:bottom-full max-md:mb-4 max-md:h-10 max-md:bg-card max-md:px-4",
        )}
      >
        {t("today")}
      </Link>
      <Link
        href={weekQuery(addDays(monday, -7))}
        aria-label={t("prevWeek")}
        className={cn(
          buttonVariants({ variant: "outline" }),
          "size-9 p-0 max-md:size-11 max-md:bg-card",
        )}
      >
        <ChevronLeft aria-hidden className="size-4" strokeWidth={1.5} />
      </Link>
      <Link
        href={weekQuery(addDays(monday, 7))}
        aria-label={t("nextWeek")}
        className={cn(
          buttonVariants({ variant: "outline" }),
          "size-9 p-0 max-md:order-last max-md:size-11 max-md:bg-card",
        )}
      >
        <ChevronRight aria-hidden className="size-4" strokeWidth={1.5} />
      </Link>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          aria-label={t("pickDate")}
          className="inline-flex h-9 items-center gap-2 rounded-full px-3 text-[15px] font-medium outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/30 max-md:h-11 max-md:min-w-0 max-md:flex-1 max-md:justify-center max-md:px-1"
        >
          <CalendarDays aria-hidden className="size-4 text-muted-foreground" strokeWidth={1.5} />
          {label}
          <ChevronDown aria-hidden className="size-3.5 text-muted-foreground" strokeWidth={1.5} />
        </PopoverTrigger>
        <PopoverContent
          align="start"
          collisionPadding={12}
          className="w-[296px] p-3 max-md:max-h-(--radix-popover-content-available-height) max-md:overflow-y-auto"
          aria-label={t("pickDate")}
        >
          <MonthPicker
            monday={monday}
            today={today}
            onPick={(day) => {
              setOpen(false);
              pickDay(day);
            }}
          />
        </PopoverContent>
      </Popover>
    </div>
  );
}

function MonthPicker({
  monday,
  today,
  onPick,
}: {
  monday: IsoDate;
  today: IsoDate;
  onPick: (day: IsoDate) => void;
}) {
  const t = useTranslations("Agenda.grid");
  const locale = useLocale() as AppLocale;
  const [month, setMonth] = useState(monday.slice(0, 7));
  const first = `${month}-01`;
  const start = addDays(first, -((new Date(`${first}T12:00:00Z`).getUTCDay() || 7) - 1));
  const cells = Array.from({ length: 42 }, (_, i) => addDays(start, i)).filter(
    (day, i) => i < 35 || day.slice(0, 7) === month,
  );
  const shift = (delta: number) => {
    const d = new Date(`${first}T12:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() + delta);
    setMonth(d.toISOString().slice(0, 7));
  };
  const intl = (day: IsoDate, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(intlLocale[locale], { timeZone: "UTC", ...options }).format(
      new Date(`${day}T12:00:00Z`),
    );
  const weekdays = Array.from({ length: 7 }, (_, i) =>
    intl(addDays(start, i), { weekday: "narrow" }),
  );

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t("prevMonth")}
          onClick={() => shift(-1)}
        >
          <ChevronLeft aria-hidden className="size-4" strokeWidth={1.5} />
        </Button>
        <span className="text-sm font-semibold capitalize">
          {intl(first, { month: "long", year: "numeric" })}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t("nextMonth")}
          onClick={() => shift(1)}
        >
          <ChevronRight aria-hidden className="size-4" strokeWidth={1.5} />
        </Button>
      </div>
      <div className="grid grid-cols-7 text-center">
        {weekdays.map((w, i) => (
          <span key={i} className="text-[11px] leading-6 text-muted-foreground uppercase">
            {w}
          </span>
        ))}
        {cells.map((day) => {
          const inWeek = day >= monday && day < addDays(monday, 7);
          const isToday = day === today;
          const target = addDays(day, -((new Date(`${day}T12:00:00Z`).getUTCDay() || 7) - 1));
          return (
            <Link
              key={day}
              href={weekQuery(target)}
              onClick={() => onPick(day)}
              aria-label={intl(day, { day: "numeric", month: "long", year: "numeric" })}
              className={cn(
                "inline-flex h-9 items-center justify-center rounded-md text-[13px] outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/30",
                day.slice(0, 7) !== month && "text-muted-foreground/60",
                inWeek && "bg-status-tint font-semibold",
                isToday && "bg-primary font-semibold text-primary-foreground hover:bg-primary",
              )}
            >
              {Number(day.slice(8))}
            </Link>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground">{t("pickHint")}</p>
    </div>
  );
}

type Placed = AgendaItem & { top: number; height: number; lane: number; lanes: number };

/** Position of each event in the day; overlapping ones sit side by side. */
function place(items: AgendaItem[], timeZone: string, startHour: number): Placed[] {
  const placed = items.map((item) => {
    const s = local(new Date(item.start), timeZone).hours;
    const e = Math.max(s + 0.25, local(new Date(item.end), timeZone).hours || 24);
    return {
      ...item,
      s,
      e,
      top: (s - startHour) * HOUR_PX + 2,
      height: (e - s) * HOUR_PX - 3,
      lane: 0,
      lanes: 1,
    };
  });
  const groups: (typeof placed)[] = [];
  for (const item of placed) {
    const group = groups.find((g) => g.some((o) => o.s < item.e && item.s < o.e));
    if (group) group.push(item);
    else groups.push([item]);
  }
  for (const group of groups) {
    const ends: number[] = [];
    for (const item of group) {
      const lane = ends.findIndex((end) => end <= item.s);
      item.lane = lane === -1 ? ends.length : lane;
      ends[item.lane] = item.e;
    }
    for (const item of group) item.lanes = ends.length;
  }
  return placed;
}

export function WeekGrid({
  items,
  monday,
  today,
  timeZone,
  now,
  projects,
}: {
  items: AgendaItem[];
  monday: IsoDate;
  today: IsoDate;
  timeZone: string;
  /** Server time at load (the line moves by itself from then on). */
  now: string;
  projects: ProjectLists;
}) {
  const t = useTranslations("Agenda.grid");
  const locale = useLocale() as AppLocale;
  const days = Array.from({ length: 5 }, (_, i) => addDays(monday, i));
  const phone = usePhone();
  const [clock, setClock] = useState(() => new Date(now));
  useEffect(() => {
    const timer = setInterval(() => setClock(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const byDay = useMemo(() => {
    const map = new Map<string, AgendaItem[]>(days.map((d) => [d, []]));
    for (const item of items) map.get(local(new Date(item.start), timeZone).day)?.push(item);
    return map;
  }, [items, timeZone, days]);
  const hours = items.map((i) => local(new Date(i.start), timeZone).hours);
  const ends = items.map((i) => local(new Date(i.end), timeZone).hours || 24);
  const startHour = Math.min(DEFAULT_START, ...hours.map(Math.floor));
  const endHour = Math.max(DEFAULT_END, ...ends.map(Math.ceil));
  const height = (endHour - startHour) * HOUR_PX;
  const nowLocal = local(clock, timeZone);
  const showNow =
    days.includes(nowLocal.day) && nowLocal.hours >= startHour && nowLocal.hours <= endHour;
  const nowTop = (nowLocal.hours - startHour) * HOUR_PX;
  const zone =
    new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "short" })
      .formatToParts(clock)
      .find((p) => p.type === "timeZoneName")?.value ?? "";

  return (
    <div className="flex flex-col gap-3">
      {/* Only known in the browser: until then, on a phone, the shape of the list. */}
      {phone === null && (
        <div aria-hidden className="flex flex-col gap-3 md:hidden">
          <Skeleton className="h-[68px] w-full rounded-md" />
          <Skeleton className="h-20 w-full rounded-lg" />
          <Skeleton className="h-20 w-full rounded-lg" />
        </div>
      )}
      {phone && (
        <DayList days={days} today={today} byDay={byDay} timeZone={timeZone} projects={projects} />
      )}
      <div
        data-tour="agenda-grid"
        className="overflow-hidden rounded-lg border bg-card shadow-card max-md:hidden"
      >
        <div className="grid grid-cols-[64px_repeat(5,minmax(0,1fr))] border-b">
          <div
            className="flex items-end justify-end px-2.5 pb-2.5 text-[11px] text-muted-foreground"
            title={t("timeZone", { zone: timeZone })}
          >
            {zone}
          </div>
          {days.map((day) => {
            const isToday = day === today;
            const date = new Date(`${day}T12:00:00Z`);
            return (
              <div
                key={day}
                className={cn(
                  "flex flex-col items-start gap-0.5 border-l px-3 pt-3 pb-2.5",
                  isToday && "bg-status-tint/40",
                )}
              >
                <span
                  className={cn(
                    "text-[11px] tracking-wide uppercase",
                    isToday ? "font-semibold text-primary" : "font-medium text-muted-foreground",
                  )}
                >
                  {new Intl.DateTimeFormat(intlLocale[locale], {
                    weekday: "short",
                    timeZone: "UTC",
                  })
                    .format(date)
                    .replace(".", "")}
                </span>
                <span
                  className={cn(
                    "-ml-1.5 inline-flex h-8 min-w-8 items-center justify-center rounded-full px-1.5 text-xl font-medium",
                    isToday
                      ? "bg-primary text-primary-foreground"
                      : day < today
                        ? "text-muted-foreground"
                        : "",
                  )}
                >
                  {date.getUTCDate()}
                </span>
              </div>
            );
          })}
        </div>
        <div className="grid grid-cols-[64px_repeat(5,minmax(0,1fr))] pt-2 pb-3">
          <div className="relative" style={{ height }}>
            {Array.from({ length: endHour - startHour }, (_, i) => (
              <span
                key={i}
                className="absolute right-2.5 font-mono text-[11px] text-muted-foreground"
                style={{ top: i * HOUR_PX + 2 }}
              >
                {String(startHour + i).padStart(2, "0")}:00
              </span>
            ))}
            {showNow && (
              <span
                className="absolute right-1.5 z-10 rounded-full bg-primary px-1.5 font-mono text-[11px] text-primary-foreground"
                style={{ top: nowTop - 8 }}
              >
                {formatTime(clock, locale, timeZone)}
              </span>
            )}
          </div>
          {days.map((day) => (
            <div
              key={day}
              className={cn("relative border-l", day === today && "bg-status-tint/40")}
              style={{ height }}
            >
              {Array.from({ length: endHour - startHour }, (_, i) => (
                <div
                  key={i}
                  aria-hidden
                  className="absolute inset-x-0 border-t border-border/60"
                  style={{ top: i * HOUR_PX }}
                >
                  <div
                    className="border-t border-dashed border-border/40"
                    style={{ marginTop: HOUR_PX / 2 }}
                  />
                </div>
              ))}
              {place(byDay.get(day) ?? [], timeZone, startHour).map((item) => (
                <EventCard key={item.key} item={item} timeZone={timeZone} projects={projects} />
              ))}
              {showNow && nowLocal.day === day && (
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-x-0 z-10 h-0.5 bg-primary"
                  style={{ top: nowTop - 1 }}
                >
                  <span className="absolute -top-1 -left-1.5 size-2.5 rounded-full bg-primary ring-2 ring-card" />
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
      <Legend />
    </div>
  );
}

const STYLE: Record<AgendaState, string> = {
  ready: "bg-muted",
  failed: "bg-destructive/10",
  processing: "bg-status-tint ring-1 ring-primary/30 ring-inset",
  recording: "bg-card ring-[1.5px] ring-recording ring-inset",
  waiting: "bg-card ring-1 ring-border ring-inset",
  scheduled: "bg-card ring-1 ring-border ring-inset",
  none: "bg-card outline-1 outline-dashed outline-input -outline-offset-1",
};

function StateIcon({ state }: { state: AgendaState }) {
  if (state === "ready")
    return <Check aria-hidden className="size-3.5 shrink-0 text-success" strokeWidth={2} />;
  if (state === "failed")
    return (
      <CircleAlert aria-hidden className="size-3.5 shrink-0 text-destructive" strokeWidth={2} />
    );
  if (state === "processing")
    return <RefreshCw aria-hidden className="size-3.5 shrink-0 text-primary" strokeWidth={2} />;
  if (state === "recording")
    return (
      <span
        aria-hidden
        className="mt-0.5 size-2 shrink-0 rounded-full bg-recording motion-safe:animate-pulse"
      />
    );
  if (state === "scheduled" || state === "waiting")
    return <Bot aria-hidden className="size-3.5 shrink-0 text-primary" strokeWidth={1.75} />;
  return null;
}

/**
 * "Project" in the window of an event with a scheduled assistant: saved as soon as it is chosen.
 */
function EventProject({ item, options }: { item: AgendaItem; options: AgendaProjects }) {
  const t = useTranslations("Agenda");
  const router = useRouter();
  const id = useId();
  const [pending, startTransition] = useTransition();
  const [value, setValue] = useOptimistic(item.project?.id ?? "");

  const choose = (projectId: string) =>
    startTransition(async () => {
      setValue(projectId);
      const result = await setMeetingProjectAction({
        meetingId: item.meetingId,
        projectId,
      }).catch(() => null);
      if (result?.ok) showToast("success", t("grid.toasts.projectSaved.title"));
      else showToast("error", t("grid.toasts.failed.title"), t("grid.toasts.failed.description"));
      // Also on failure: the meeting may have been rescheduled meanwhile.
      router.refresh();
    });

  return (
    <div className="flex flex-col gap-1.5 px-2 pb-2">
      <label htmlFor={id} className="text-[13px] text-muted-foreground">
        {t("project.label")}
      </label>
      <ProjectSelect
        id={id}
        value={value}
        current={item.project}
        options={options}
        disabled={pending}
        onChange={choose}
      />
      <ProjectHelp id={id} value={value} sharing={options.sharing} />
    </div>
  );
}

/** What can be done with an event, in the grid and in the day list: send or cancel its assistant. */
function useEventActions(item: AgendaItem, timeZone: string) {
  const t = useTranslations("Agenda.grid");
  const locale = useLocale() as AppLocale;
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [confirm, setConfirm] = useState(false);

  const send = () =>
    startTransition(async () => {
      const result = await sendBotToEventAction(item.sendEventId).catch(() => null);
      if (!result?.ok) {
        showToast("error", t("toasts.failed.title"), t("toasts.failed.description"));
        return;
      }
      showToast(
        "success",
        t("toasts.scheduled.title"),
        t("toasts.scheduled.description", {
          meeting: item.title,
          time: formatTime(new Date(item.start), locale, timeZone),
        }),
      );
      router.refresh();
    });

  const cancel = () =>
    startTransition(async () => {
      const result = await cancelScheduledBotAction(item.meetingId).catch(() => null);
      setConfirm(false);
      if (!result?.ok) {
        showToast("error", t("toasts.failed.title"), t("toasts.failed.description"));
        return;
      }
      showToast(
        "info",
        t("toasts.cancelled.title"),
        t("toasts.cancelled.description", { meeting: item.title }),
      );
      router.refresh();
    });

  return { pending, send, cancel, confirm, setConfirm };
}

/**
 * An event with a scheduled assistant: pressing it (`children`, a PopoverTrigger) opens the window
 * with its project, "Open the meeting" and "Cancel assistant", which asks for confirmation.
 */
function ScheduledEvent({
  item,
  time,
  projects,
  actions,
  children,
}: {
  item: AgendaItem;
  time: string;
  projects: ProjectLists;
  actions: ReturnType<typeof useEventActions>;
  children: React.ReactNode;
}) {
  const t = useTranslations("Agenda.grid");
  const { pending, cancel, confirm, setConfirm } = actions;
  return (
    <>
      <Popover>
        {children}
        <PopoverContent align="start" className="flex w-72 flex-col gap-1 p-2">
          <div className="px-2 pt-1 pb-2">
            <div className="text-sm font-medium">{item.title}</div>
            <div className="font-mono text-xs text-muted-foreground">{time}</div>
          </div>
          {item.projectChoice && (
            <EventProject item={item} options={projects[item.projectChoice]} />
          )}
          {item.canOpen && item.meetingId && (
            <Link
              href={{ pathname: "/meetings/[id]", params: { id: item.meetingId } }}
              className="flex h-9 items-center rounded-md px-2 text-sm hover:bg-accent"
            >
              {t("open")}
            </Link>
          )}
          <button
            type="button"
            onClick={() => setConfirm(true)}
            className="flex h-9 items-center rounded-md px-2 text-left text-sm text-destructive hover:bg-accent"
          >
            {t("cancel")}
          </button>
        </PopoverContent>
      </Popover>
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("confirm.title", { meeting: item.title })}</AlertDialogTitle>
            <AlertDialogDescription>{t("confirm.description")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>{t("confirm.back")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={pending}
              onClick={(event) => {
                event.preventDefault();
                cancel();
              }}
            >
              {t("confirm.confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function EventCard({
  item,
  timeZone,
  projects,
}: {
  item: Placed;
  timeZone: string;
  projects: ProjectLists;
}) {
  const t = useTranslations("Agenda.grid");
  const locale = useLocale() as AppLocale;
  const actions = useEventActions(item, timeZone);
  const { pending, send } = actions;
  const short = item.height < 50;
  const time = `${formatTime(new Date(item.start), locale, timeZone)} – ${formatTime(new Date(item.end), locale, timeZone)}`;
  const label = t(`states.${item.state}`);
  const showLabel =
    item.height >= 70 && ["recording", "processing", "failed", "waiting"].includes(item.state);
  const width = 100 / item.lanes;
  const style = {
    top: item.top,
    height: Math.max(item.height, 22),
    left: `calc(${item.lane * width}% + 3px)`,
    width: `calc(${width}% - 9px)`,
  };

  const body = (
    <>
      <span className="flex min-w-0 items-start gap-1.5">
        <span
          className={cn(
            "min-w-0 flex-1 font-medium",
            short ? "line-clamp-1 text-[11px] leading-[14px]" : "line-clamp-2 text-xs leading-4",
            item.state === "processing" && "text-primary",
          )}
        >
          {item.title}
        </span>
        <StateIcon state={item.state} />
      </span>
      {!short && (
        <span className="font-mono text-[11px] leading-[14px] text-muted-foreground">{time}</span>
      )}
      {showLabel && (
        <span
          className={cn(
            "text-[11px] font-medium",
            item.state === "recording" || item.state === "failed"
              ? "text-destructive"
              : "text-primary",
          )}
        >
          {label}
        </span>
      )}
    </>
  );
  const base = cn(
    "absolute z-[1] flex flex-col gap-0.5 overflow-hidden rounded-md text-left outline-none transition-[filter] duration-(--duration-fast) focus-visible:ring-3 focus-visible:ring-ring/30",
    short ? "px-2 py-[3px]" : "px-2 py-1.5",
    STYLE[item.state],
  );
  const title = `${item.title} · ${time} · ${label}`;

  if (item.state === "none") {
    return (
      <div
        className={base}
        style={style}
        title={title}
        data-testid="agenda-event"
        data-state={item.state}
      >
        {body}
        {item.sendEventId && !short && (
          <Button
            type="button"
            size="xs"
            className="mt-auto self-start gap-1"
            disabled={pending}
            onClick={send}
          >
            <Bot aria-hidden className="size-3" strokeWidth={1.75} />
            {pending ? t("sending") : t("send")}
          </Button>
        )}
      </div>
    );
  }

  if (item.canCancel) {
    return (
      <ScheduledEvent item={item} time={time} projects={projects} actions={actions}>
        <PopoverTrigger
          className={cn(base, "hover:brightness-[0.97]")}
          style={style}
          title={title}
          data-testid="agenda-event"
          data-state={item.state}
        >
          {body}
        </PopoverTrigger>
      </ScheduledEvent>
    );
  }

  if (item.canOpen && item.meetingId) {
    return (
      <Link
        href={{ pathname: "/meetings/[id]", params: { id: item.meetingId } }}
        className={cn(base, "hover:brightness-[0.97]")}
        style={style}
        title={title}
        data-testid="agenda-event"
        data-state={item.state}
      >
        {body}
      </Link>
    );
  }
  return (
    <div
      className={base}
      style={style}
      title={title}
      data-testid="agenda-event"
      data-state={item.state}
    >
      {body}
    </div>
  );
}

/**
 * The week on a phone: Monday to Friday to tap and the list of the chosen day. Opens on today; in
 * another week (or at the weekend), on Monday. Coming back to a week, the day chosen there stays.
 */
function DayList({
  days,
  today,
  byDay,
  timeZone,
  projects,
}: {
  days: IsoDate[];
  today: IsoDate;
  byDay: Map<string, AgendaItem[]>;
  timeZone: string;
  projects: ProjectLists;
}) {
  const t = useTranslations("Agenda.grid");
  const locale = useLocale() as AppLocale;
  const [picked, setPicked] = useState<IsoDate | null>(null);
  // "Today" and the date picker, in the bar above, also choose the day.
  useEffect(() => {
    const onPick = (event: Event) => setPicked((event as CustomEvent<IsoDate>).detail);
    window.addEventListener(PICK_DAY_EVENT, onPick);
    return () => window.removeEventListener(PICK_DAY_EVENT, onPick);
  }, []);
  const selected =
    picked && days.includes(picked) ? picked : days.includes(today) ? today : days[0]!;
  const items = [...(byDay.get(selected) ?? [])].sort(
    (a, b) => new Date(a.start).getTime() - new Date(b.start).getTime(),
  );
  const intl = (day: IsoDate, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(intlLocale[locale], { timeZone: "UTC", ...options }).format(
      new Date(`${day}T12:00:00Z`),
    );

  return (
    <div data-tour="agenda-grid" className="flex flex-col gap-3">
      <div role="group" aria-label={t("days")} className="grid grid-cols-5 gap-1.5">
        {days.map((day) => {
          const active = day === selected;
          return (
            <button
              key={day}
              type="button"
              aria-pressed={active}
              aria-current={day === today ? "date" : undefined}
              aria-label={intl(day, { weekday: "long", day: "numeric", month: "long" })}
              onClick={() => setPicked(day)}
              className={cn(
                "flex flex-col items-center rounded-md border py-2 outline-none transition-colors duration-(--duration-fast) focus-visible:ring-3 focus-visible:ring-ring/30",
                active ? "border-primary bg-primary text-primary-foreground" : "bg-card",
                !active && day === today && "border-primary text-primary",
              )}
            >
              <span className={cn("text-[11px] uppercase", !active && "text-muted-foreground")}>
                {/* In Portuguese the short form is the whole word ("segunda"). */}
                {intl(day, { weekday: "short" }).slice(0, 3)}
              </span>
              <span className="text-xl font-semibold">{Number(day.slice(8))}</span>
              {/* A dot on the days with meetings. */}
              <span
                aria-hidden
                className={cn(
                  "size-1 rounded-full",
                  (byDay.get(day) ?? []).length > 0 && "bg-current",
                )}
              />
            </button>
          );
        })}
      </div>
      {items.length === 0 ? (
        <p className="rounded-lg border bg-card px-4 py-8 text-center text-muted-foreground shadow-card">
          {t("emptyDay")}
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {items.map((item) => (
            <li key={item.key}>
              <DayEvent item={item} timeZone={timeZone} projects={projects} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** One event of the day list: the same actions as in the grid, with the status always written. */
function DayEvent({
  item,
  timeZone,
  projects,
}: {
  item: AgendaItem;
  timeZone: string;
  projects: ProjectLists;
}) {
  const t = useTranslations("Agenda.grid");
  const locale = useLocale() as AppLocale;
  const actions = useEventActions(item, timeZone);
  const start = formatTime(new Date(item.start), locale, timeZone);
  const end = formatTime(new Date(item.end), locale, timeZone);
  const canSend = item.state === "none" && item.sendEventId;
  const base =
    "flex w-full items-start gap-3.5 rounded-lg border bg-card px-4 py-3.5 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/30";
  const body = (
    <>
      <span className="flex w-10 shrink-0 flex-col font-mono text-[13px] leading-5">
        <span>{start}</span>
        <span className="text-muted-foreground">{end}</span>
      </span>
      <span className="flex min-w-0 flex-1 flex-col items-start gap-1">
        <span className="text-[15px] leading-5 font-semibold break-words">{item.title}</span>
        {canSend ? (
          <Button
            type="button"
            variant="outline"
            className="mt-1 h-10 gap-2 bg-card px-4"
            disabled={actions.pending}
            onClick={actions.send}
          >
            <Bot aria-hidden className="size-4" strokeWidth={1.5} />
            {actions.pending ? t("sending") : t("send")}
          </Button>
        ) : (
          <span
            className={cn(
              "inline-flex items-center gap-1.5 text-[13px]",
              DAY_STATE_COLOR[item.state],
            )}
          >
            <StateIcon state={item.state} />
            {item.state === "scheduled" || item.state === "none"
              ? t(`legend.${item.state}`)
              : t(`states.${item.state}`)}
          </span>
        )}
      </span>
    </>
  );
  const data = { "data-testid": "agenda-day-event", "data-state": item.state };

  if (item.state === "none")
    return (
      <div {...data} className={cn(base, "border-dashed border-input")}>
        {body}
      </div>
    );
  if (item.canCancel)
    return (
      <ScheduledEvent item={item} time={`${start} – ${end}`} projects={projects} actions={actions}>
        {/* The status goes on a wrapper: Radix uses data-state for open and closed. */}
        <div {...data}>
          <PopoverTrigger className={cn(base, "shadow-card active:bg-accent")}>
            {body}
          </PopoverTrigger>
        </div>
      </ScheduledEvent>
    );
  if (item.canOpen && item.meetingId)
    return (
      <Link
        {...data}
        href={{ pathname: "/meetings/[id]", params: { id: item.meetingId } }}
        className={cn(base, "shadow-card active:bg-accent")}
      >
        {body}
      </Link>
    );
  return (
    <div {...data} className={cn(base, "shadow-card")}>
      {body}
    </div>
  );
}

const DAY_STATE_COLOR: Record<AgendaState, string> = {
  ready: "text-success",
  failed: "text-destructive",
  processing: "text-primary",
  recording: "text-destructive",
  waiting: "text-primary",
  scheduled: "text-primary",
  none: "text-muted-foreground",
};

function Legend() {
  const t = useTranslations("Agenda.grid.legend");
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-muted-foreground max-md:hidden">
      <span className="inline-flex items-center gap-1.5">
        <Bot aria-hidden className="size-3.5 text-primary" strokeWidth={1.75} />
        {t("scheduled")}
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden className="size-2 rounded-full bg-recording" />
        {t("recording")}
      </span>
      <span className="inline-flex items-center gap-1.5">
        <RefreshCw aria-hidden className="size-3 text-primary" strokeWidth={2} />
        {t("processing")}
      </span>
      <span className="inline-flex items-center gap-1.5">
        <Check aria-hidden className="size-3 text-success" strokeWidth={2} />
        {t("ready")}
      </span>
      <span className="inline-flex items-center gap-1.5">
        <CircleAlert aria-hidden className="size-3 text-destructive" strokeWidth={2} />
        {t("failed")}
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden className="h-2.5 w-3.5 rounded-[3px] border border-dashed border-input" />
        {t("none")}
      </span>
    </div>
  );
}
