"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { Bot, CircleAlert, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { flushSync } from "react-dom";
import { useRouter } from "@/i18n/navigation";
import { SubmitButton } from "@/components/auth/auth-card";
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
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  activeMeetingsAction,
  removeBotAction,
  retryBotAction,
  sendBotAction,
  type MeetingError,
} from "@/server/actions/meetings";
import type { ActiveMeeting } from "@/server/data/meetings";
import { ProjectHelp, ProjectSelect, type AgendaProjects } from "./project-select";
import { ZoneKicker } from "@/components/common/zone-kicker";

// Calendar › "Send the assistant to a meeting now" and the "Active assistants" panel. The panel
// asks for the status every 5 s while there are active assistants.

const POLL_MS = 5_000;
const PLATFORM: Record<ActiveMeeting["platform"], string> = {
  TEAMS: "Teams",
  GOOGLE_MEET: "Google Meet",
  ZOOM: "Zoom",
};
const active = (m: ActiveMeeting) => m.status !== "FAILED";

export function AssistantsArea({
  initial,
  title,
  toolbar,
  grid,
  projects,
}: {
  initial: ActiveMeeting[];
  title: string;
  /** Today, weeks and date picker (below the title). */
  toolbar?: React.ReactNode;
  /** The weekly grid. */
  grid?: React.ReactNode;
  /** Projects this person can give to the meeting the assistant is sent to. */
  projects: AgendaProjects;
}) {
  const t = useTranslations("Agenda");
  const router = useRouter();
  const [meetings, setMeetings] = useState(initial);
  const [link, setLink] = useState("");
  const [projectId, setProjectId] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [sending, startSending] = useTransition();
  // On a phone the fields open from a button.
  const [formOpen, setFormOpen] = useState(false);
  const linkRef = useRef<HTMLInputElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const previous = useRef(new Map(initial.map((m) => [m.id, m.status])));

  const refresh = useCallback(async () => {
    const next = await activeMeetingsAction().catch(() => null);
    if (!next) return;
    // Notices when the status changes (e.g. it joined and started recording).
    for (const m of next) {
      const before = previous.current.get(m.id);
      if (m.status === "RECORDING" && before && before !== "RECORDING") {
        showToast(
          "success",
          t("toasts.recording.title"),
          t("toasts.recording.description", { platform: PLATFORM[m.platform] }),
        );
      }
    }
    // An assistant changed status: the grid changes too.
    const changed =
      next.length !== previous.current.size ||
      next.some((m) => previous.current.get(m.id) !== m.status);
    previous.current = new Map(next.map((m) => [m.id, m.status]));
    setMeetings(next);
    if (changed) router.refresh();
  }, [t, router]);

  // While there are active assistants, asks every 5 s.
  const polling = meetings.some(active);
  useEffect(() => {
    if (!polling) return;
    const timer = setInterval(refresh, POLL_MS);
    return () => clearInterval(timer);
  }, [polling, refresh]);

  const errorToast = (error: MeetingError) => {
    const key =
      error === "missingLink"
        ? "missing"
        : error === "invalidLink"
          ? "invalid"
          : error === "alreadyActive" || error === "busy" || error === "invalidProject"
            ? error
            : error === "sendFailed"
              ? "failed"
              : "generic";
    showToast("error", t(`toasts.${key}.title`), t(`toasts.${key}.description`));
  };

  const send = (event: React.FormEvent) => {
    event.preventDefault();
    if (sending) return;
    startSending(async () => {
      const result = await sendBotAction({ link, projectId }).catch(() => ({
        ok: false as const,
        error: "sendFailed" as const,
      }));
      if (!result.ok) {
        setInvalid(result.error === "missingLink" || result.error === "invalidLink");
        errorToast(result.error);
        // The list changed meanwhile (e.g. removed from the team): show the current one.
        if (result.error === "invalidProject") {
          setProjectId("");
          router.refresh();
        }
        return;
      }
      setInvalid(false);
      setLink("");
      setProjectId("");
      setFormOpen(false);
      // The fields close with the focus inside: it goes back to the button (only there on a phone).
      if (toggleRef.current?.offsetParent) toggleRef.current.focus();
      showToast(
        "success",
        t("toasts.sent.title"),
        t("toasts.sent.description", { platform: result.platform }),
      );
      await refresh();
    });
  };

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-4 max-md:w-full">
          <div>
            <ZoneKicker zone="agenda" />
            <h1 className="text-display">{title}</h1>
          </div>
          {toolbar}
        </div>
        <div data-tour="agenda-send" className="w-full max-w-[680px] max-md:max-w-none">
          <Button
            ref={toggleRef}
            type="button"
            variant={formOpen ? "outline" : "default"}
            aria-expanded={formOpen}
            aria-controls="send-form"
            className="h-12 w-full gap-2 text-[15px] md:hidden"
            onClick={() => {
              // The fields must be on screen before they can take the focus.
              flushSync(() => setFormOpen(!formOpen));
              if (!formOpen) linkRef.current?.focus();
            }}
          >
            {formOpen ? (
              <X aria-hidden className="size-4" strokeWidth={1.5} />
            ) : (
              <Bot aria-hidden className="size-4" strokeWidth={1.5} />
            )}
            {formOpen ? t("send.close") : t("send.open")}
          </Button>
          <form
            id="send-form"
            onSubmit={send}
            noValidate
            className={cn(
              "grid w-full grid-cols-[minmax(0,1fr)_200px_auto] gap-x-2 gap-y-1.5 max-md:mt-3 max-md:grid-cols-1 max-md:rounded-lg max-md:border max-md:bg-card max-md:p-4 max-md:shadow-card",
              !formOpen && "max-md:hidden",
            )}
          >
            <label
              htmlFor="meeting-link"
              className="text-[13px] text-muted-foreground max-md:order-1"
            >
              {t("send.label")}
            </label>
            <label
              htmlFor="meeting-project"
              className="col-span-2 text-[13px] text-muted-foreground max-md:order-2 max-md:col-span-1"
            >
              {t("project.label")}
            </label>
            <Input
              ref={linkRef}
              id="meeting-link"
              type="url"
              inputMode="url"
              autoComplete="off"
              value={link}
              placeholder={t("send.placeholder")}
              aria-invalid={invalid}
              onChange={(e) => {
                setLink(e.target.value);
                setInvalid(false);
              }}
              className="h-10 max-md:order-1 max-md:mb-2 max-md:h-11"
            />
            <ProjectSelect
              id="meeting-project"
              value={projectId}
              options={projects}
              disabled={sending}
              className="h-10 bg-card max-md:order-2 max-md:h-11"
              onChange={setProjectId}
            />
            <SubmitButton
              pending={sending}
              pendingLabel={t("send.sending")}
              className="h-10 w-auto gap-2 px-4 max-md:order-4 max-md:h-11 max-md:w-full"
            >
              <Bot aria-hidden className="size-4" strokeWidth={1.5} />
              {t("send.submit")}
            </SubmitButton>
            {/* No width of its own: the notice text must not widen the button's column. */}
            <div className="col-span-2 col-start-2 min-h-4 w-0 min-w-full max-md:order-3 max-md:col-span-1 max-md:col-start-1">
              <ProjectHelp id="meeting-project" value={projectId} sharing={projects.sharing} />
            </div>
          </form>
        </div>
      </div>

      {/* Narrower than 1024 px, the panel goes below the grid; on a phone, above the day list. */}
      <div className="grid grid-cols-[minmax(0,1fr)_260px] items-start gap-6 max-lg:grid-cols-1 max-md:gap-4">
        <div className="min-w-0">{grid}</div>
        <ActivePanel meetings={meetings} onChanged={refresh} />
      </div>
    </>
  );
}

function ActivePanel({
  meetings,
  onChanged,
}: {
  meetings: ActiveMeeting[];
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations("Agenda");
  const count = meetings.filter(active).length;
  return (
    <section
      aria-labelledby="active-assistants"
      data-tour="agenda-active"
      className={cn(
        "overflow-hidden rounded-lg border bg-card shadow-card max-md:order-first",
        // On a phone it only takes up space when there is something to show.
        meetings.length === 0 && "max-md:hidden",
      )}
    >
      <div className="flex items-center gap-2 border-b px-4 py-3.5">
        <h2 id="active-assistants" className="font-semibold">
          {t("active.title")}
        </h2>
        {count > 0 && (
          <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-secondary px-1.5 font-mono text-xs tabular-nums">
            {count}
          </span>
        )}
      </div>
      {meetings.length === 0 ? (
        <div className="px-4 py-6 text-center">
          <p className="font-medium">{t("active.empty")}</p>
          <p className="mt-1 text-[13px] text-muted-foreground">{t("active.emptyHint")}</p>
        </div>
      ) : (
        <ul>
          {meetings.map((m) => (
            <li key={m.id} className="border-b last:border-b-0" data-testid="active-assistant">
              <ActiveItem meeting={m} onChanged={onChanged} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ActiveItem({
  meeting,
  onChanged,
}: {
  meeting: ActiveMeeting;
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations("Agenda");
  const reasons = useTranslations("Shell.notifications.reasons");
  const [confirm, setConfirm] = useState(false);
  const [pending, startTransition] = useTransition();
  // Just sent (joining) looks the same as in the waiting room.
  const status = meeting.status === "SCHEDULED" ? "WAITING_ROOM" : meeting.status;
  const recording = status === "RECORDING";
  const failed = status === "FAILED";

  const remove = () =>
    startTransition(async () => {
      const result = await removeBotAction({ meetingId: meeting.id }).catch(() => null);
      if (!result?.ok) {
        showToast("error", t("toasts.generic.title"), t("toasts.generic.description"));
        return;
      }
      showToast(
        "success",
        t("toasts.removed.title"),
        recording ? t("toasts.removed.recording") : t("toasts.removed.waiting"),
      );
      await onChanged();
    });

  const retry = () =>
    startTransition(async () => {
      const result = await retryBotAction({ meetingId: meeting.id }).catch(() => null);
      if (!result?.ok) {
        const key =
          result?.error === "alreadyActive" || result?.error === "busy" ? result.error : "failed";
        showToast("error", t(`toasts.${key}.title`), t(`toasts.${key}.description`));
        return;
      }
      showToast(
        "success",
        t("toasts.sent.title"),
        t("toasts.sent.description", { platform: result.platform }),
      );
      await onChanged();
    });

  return (
    <div
      className={cn(
        "flex flex-col gap-2.5 p-4",
        recording && "shadow-[inset_3px_0_0_var(--recording)]",
        failed && "bg-destructive/5",
      )}
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className="inline-flex size-8 shrink-0 items-center justify-center rounded-md bg-secondary text-muted-foreground"
        >
          <Bot className="size-4" strokeWidth={1.5} />
        </span>
        <div className="min-w-0">
          <div className="font-medium">{meeting.title}</div>
          <div className="text-xs text-muted-foreground">
            {meeting.scheduledTime
              ? t("active.byCalendar", {
                  platform: PLATFORM[meeting.platform],
                  time: meeting.scheduledTime,
                })
              : t("active.byLink", { platform: PLATFORM[meeting.platform] })}
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2">
        <span
          className={cn(
            "inline-flex h-6 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium",
            failed && "border-transparent bg-destructive/10 text-destructive",
          )}
        >
          {failed ? (
            <CircleAlert aria-hidden className="size-3.5" strokeWidth={2} />
          ) : (
            <span
              aria-hidden
              className={cn(
                "size-2 rounded-full",
                recording ? "animate-pulse bg-recording" : "bg-warning",
              )}
            />
          )}
          {t(`status.${status}`)}
        </span>
        {recording && meeting.recordingStartedAt && (
          <Timer since={meeting.recordingStartedAt} label={t("active.timer")} />
        )}
      </div>

      <p className="text-[13px] text-muted-foreground">
        {failed
          ? reasons((meeting.failureCode ?? "other") as "other", { minutes: 10 })
          : t(`active.hint.${status as "WAITING_ROOM" | "RECORDING"}`)}
      </p>

      {meeting.canManage &&
        (failed ? (
          <Button
            type="button"
            variant="outline"
            className="h-8 self-start px-3"
            disabled={pending}
            onClick={retry}
          >
            {pending ? t("active.retrying") : t("active.retry")}
          </Button>
        ) : (
          <Button
            type="button"
            variant="outline"
            className="h-8 self-start px-3 text-destructive hover:text-destructive"
            disabled={pending}
            onClick={() => setConfirm(true)}
          >
            {t("active.remove")}
          </Button>
        ))}

      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("confirm.title", { meeting: meeting.title })}</AlertDialogTitle>
            <AlertDialogDescription>
              {recording ? t("confirm.recording") : t("confirm.waiting")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("confirm.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                setConfirm(false);
                remove();
              }}
            >
              {t("confirm.confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** Running duration: "04:12" or "1:04:12". */
function Timer({ since, label }: { since: string; label: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const total = Math.max(0, Math.floor((now - Date.parse(since)) / 1000));
  const h = Math.floor(total / 3600);
  const mm = String(Math.floor((total % 3600) / 60)).padStart(2, "0");
  const ss = String(total % 60).padStart(2, "0");
  return (
    <span aria-label={label} className="font-mono text-xs tabular-nums">
      {h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`}
    </span>
  );
}
