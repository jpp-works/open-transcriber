"use client";

import { useEffect, useId, useMemo, useOptimistic, useRef, useState, useTransition } from "react";
import {
  Calendar,
  Check,
  ChevronDown,
  ChevronLeft,
  CircleAlert,
  Clock,
  Eye,
  Folder,
  Lock,
  Mail,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Share2,
  Users,
  Video,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useLastScreen } from "@/components/shell/last-screen";
import { SCREEN_LABEL } from "@/components/shell/main-nav";
import { showToast } from "@/components/shell/toaster";
import { Avatar } from "@/components/shell/avatar";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Link, useRouter } from "@/i18n/navigation";
import type { AppLocale } from "@/i18n/routing";
import type { IsoDate } from "@/lib/dates";
import {
  dueState,
  formatDueDay,
  formatMeetingDay,
  formatShortDate,
  formatStamp,
  formatTime,
} from "@/lib/format/dates";
import { cn } from "@/lib/utils";
import { setMeetingProjectAction } from "@/server/actions/share";
import { regenerateSummaryAction } from "@/server/actions/summary";
import { setTaskDoneAction } from "@/server/actions/tasks";
import type { MeetingDetail, MeetingTask } from "@/server/data/meeting-detail";
import { ExportMenu } from "./export-menu";
import { AssociateMenu, DissociateButton } from "./participant-match";
import { PersonalPanel } from "./personal-panel";
import { type AskedProject, ProjectQuestionsDialog } from "./project-questions";
import { ShareDialog } from "./share-dialog";
import { clock, SummaryEditor, SummaryRead, SummaryToolbar } from "./summary-section";
import { TaskSheet } from "./task-sheet";
import { RestoreConfirm, VersionsSheet } from "./versions-sheet";
import { ZoneKicker } from "@/components/common/zone-kicker";

// Meeting: header with Share and the project, Summary (versions, edit, notes) and Transcript,
// tasks, participants and "Shared with". Anyone who received it as shared sees only the included
// parts.

export type MeetingViewData = Omit<MeetingDetail, "startAt" | "endAt"> & {
  startAt: string | null;
  endAt: string | null;
};

const PLATFORM = { TEAMS: "Teams", GOOGLE_MEET: "Google Meet", ZOOM: "Zoom" } as const;

/** While the summary is being prepared, the page refreshes by itself. */
const REFRESH_MS = 8000;

/** Without accents or case, for the search. */
const fold = (value: string) =>
  value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

type Tab = "summary" | "personal" | "transcript";

export function MeetingView({
  meeting,
  today,
  timeZone,
  selfId,
  selfName,
  selfEmail,
  initialAt = null,
}: {
  meeting: MeetingViewData;
  /** Today in the company's time zone (due dates). */
  today: IsoDate;
  timeZone: string;
  selfId: string;
  selfName: string;
  selfEmail: string;
  /** Open the transcript at this point (ms), coming from the History search. */
  initialAt?: number | null;
}) {
  const t = useTranslations("Meeting");
  const nav = useTranslations("Shell");
  const back = useLastScreen();
  const locale = useLocale() as AppLocale;
  const router = useRouter();
  const tabs: Tab[] = [
    ...(meeting.parts.summary ? (["summary"] as const) : []),
    ...(meeting.canPersonal ? (["personal"] as const) : []),
    ...(meeting.parts.transcript ? (["transcript"] as const) : []),
  ];
  const jump = initialAt !== null && meeting.parts.transcript;
  const [tab, setTab] = useState<Tab>(jump ? "transcript" : (tabs[0] ?? "summary"));
  const [focus, setFocus] = useState<{ startMs: number; at: number } | null>(
    jump ? { startMs: initialAt!, at: 0 } : null,
  );
  const [taskSheet, setTaskSheet] = useState<{ open: boolean; task: MeetingTask | null }>({
    open: false,
    task: null,
  });
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [viewing, setViewing] = useState<number | null>(null);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [restoring, setRestoring] = useState<number | null>(null);

  const preparing =
    meeting.summaryState === "PENDING" ||
    meeting.summaryState === "GENERATING" ||
    ["SCHEDULED", "WAITING_ROOM", "RECORDING", "PROCESSING"].includes(meeting.status);
  useEffect(() => {
    // Does not refresh in the middle of an edit (what is being typed would be lost).
    if (!preparing || editing) return;
    const timer = setInterval(() => router.refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [preparing, editing, router]);

  const ready = meeting.status === "READY";
  const current = meeting.versions.at(-1) ?? null;
  const shown = (viewing !== null && meeting.versions.find((v) => v.number === viewing)) || current;
  const viewingOld = !!shown && !!current && shown.number !== current.number;
  // There is already a summary and the AI is writing another (project chosen later) or failed to.
  const rewriting =
    !!current && (meeting.summaryState === "PENDING" || meeting.summaryState === "GENERATING");
  const rewriteFailed = !!current && meeting.summaryState === "FAILED";
  const openAt = (startMs: number) => {
    setTab("transcript");
    setFocus({ startMs, at: Date.now() });
  };

  const toolbar =
    tab === "summary" && current ? (
      <SummaryToolbar
        current={current}
        versionsCount={meeting.versions.length}
        editing={editing}
        saving={saving}
        canEdit={meeting.canEdit && !viewingOld && !rewriting}
        timeZone={timeZone}
        onVersions={() => setVersionsOpen(true)}
        onEdit={() => setEditing(true)}
        onCancel={() => setEditing(false)}
      />
    ) : tab === "transcript" ? (
      <span className="inline-flex items-center gap-1.5 py-2 text-xs text-muted-foreground">
        <Lock aria-hidden className="size-3.5" strokeWidth={1.5} />
        {t("transcript.locked")}
      </span>
    ) : tab === "personal" ? (
      <span className="inline-flex items-center gap-1.5 py-2 text-xs text-muted-foreground">
        <Eye aria-hidden className="size-3.5" strokeWidth={1.5} />
        {t("personal.onlyYou")}
      </span>
    ) : null;

  const banner =
    viewingOld && shown ? (
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-md bg-status-tint px-3 py-2.5 text-[13px]">
        <span>
          {t("versions.viewingBanner", {
            n: shown.number,
            who: shown.author ?? t("versions.byAI"),
            when: formatStamp(new Date(shown.createdAt), locale, new Date(), timeZone),
          })}
        </span>
        <span className="inline-flex gap-4">
          {meeting.canEdit && (
            <button
              type="button"
              onClick={() => setRestoring(shown.number)}
              className="rounded-sm font-medium text-primary outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/30"
            >
              {t("versions.restoreThis")}
            </button>
          )}
          <button
            type="button"
            onClick={() => setViewing(null)}
            className="rounded-sm font-medium text-primary outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/30"
          >
            {t("versions.backCurrent")}
          </button>
        </span>
      </div>
    ) : undefined;

  return (
    <div className="mx-auto flex w-full max-w-[1216px] flex-col gap-6">
      {/* Goes back to the screen it came from, just as it was; without an origin, the Calendar. */}
      <Link
        href={back}
        className="inline-flex items-center gap-1 self-start text-[13px] text-muted-foreground hover:text-foreground"
      >
        <ChevronLeft aria-hidden className="size-3.5" strokeWidth={1.5} />
        {nav(`nav.${SCREEN_LABEL[back.pathname]}`)}
      </Link>

      <div className="flex items-start justify-between gap-4 max-md:flex-col">
        <Header meeting={meeting} timeZone={timeZone} />
        <div
          className="flex shrink-0 gap-2 max-md:w-full"
          data-tour={meeting.canShare && ready ? "meeting-share" : undefined}
        >
          {meeting.canShare && ready && current && (
            <ExportMenu
              meetingId={meeting.id}
              version={current.number}
              hasTemplate={meeting.hasTemplate}
            />
          )}
          {meeting.canShare && ready && (
            <Button
              type="button"
              className="h-10 shrink-0 gap-2 px-4 max-md:h-11 max-md:flex-1"
              onClick={() => setShareOpen(true)}
            >
              <Share2 aria-hidden className="size-4" strokeWidth={1.5} />
              {t("share")}
            </Button>
          )}
        </div>
      </div>

      {/* Narrower than 1024 px, who took part and who it was shared with go to the end. */}
      <div className="grid grid-cols-[minmax(0,1fr)_320px] items-start gap-6 max-lg:grid-cols-1 max-md:gap-4">
        <div className="flex min-w-0 flex-col gap-6 max-md:gap-4">
          {(!ready || tabs.length > 0) && (
            <section className="rounded-lg border bg-card shadow-card">
              {ready ? (
                <>
                  <Tabs tabs={tabs} tab={tab} onTab={setTab} right={toolbar} />
                  {tab === "summary" ? (
                    <div id="panel-summary" role="tabpanel" aria-labelledby="tab-summary">
                      {!shown ? (
                        <SummaryPending meeting={meeting} />
                      ) : editing && current ? (
                        <SummaryEditor
                          key={current.number}
                          meetingId={meeting.id}
                          current={current}
                          onSaving={setSaving}
                          onDone={() => setEditing(false)}
                        />
                      ) : (
                        <>
                          {rewriting && (
                            <p
                              role="status"
                              className="mx-6 mt-6 flex items-center gap-2 rounded-md bg-status-tint max-md:mx-4 max-md:mt-4 px-3 py-2.5 text-[13px] text-primary"
                            >
                              <RefreshCw
                                aria-hidden
                                className="size-4 motion-safe:animate-spin"
                                strokeWidth={1.5}
                              />
                              {t("summaryRewriting")}
                            </p>
                          )}
                          {rewriteFailed && <SummaryFailed meeting={meeting} />}
                          <SummaryRead
                            meetingId={meeting.id}
                            version={shown}
                            isCurrent={!viewingOld}
                            canEdit={meeting.canEdit}
                            canOpenTranscript={meeting.parts.transcript}
                            timeZone={timeZone}
                            onOpenAt={openAt}
                            banner={banner}
                          />
                        </>
                      )}
                    </div>
                  ) : tab === "personal" ? (
                    <div id="panel-personal" role="tabpanel" aria-labelledby="tab-personal">
                      <PersonalPanel
                        meetingId={meeting.id}
                        personal={meeting.personal}
                        me={meeting.me}
                        selfName={selfName}
                        selfEmail={selfEmail}
                        timeZone={timeZone}
                        onOpenAt={openAt}
                      />
                    </div>
                  ) : (
                    <div id="panel-transcript" role="tabpanel" aria-labelledby="tab-transcript">
                      <TranscriptPanel segments={meeting.segments} focus={focus} />
                    </div>
                  )}
                </>
              ) : (
                <NotReady meeting={meeting} />
              )}
            </section>
          )}

          {ready && meeting.parts.tasks && (tab === "summary" || !meeting.parts.summary) && (
            <TasksCard
              meeting={meeting}
              today={today}
              onCreate={() => setTaskSheet({ open: true, task: null })}
              onEdit={(task) => setTaskSheet({ open: true, task })}
            />
          )}
        </div>

        <aside className="flex flex-col gap-4">
          <Participants meeting={meeting} />
          {ready && <SharedWith meeting={meeting} onManage={() => setShareOpen(true)} />}
        </aside>
      </div>

      <TaskSheet
        open={taskSheet.open}
        task={taskSheet.task}
        meeting={meeting}
        selfId={selfId}
        selfName={selfName}
        onOpenChange={(open) => setTaskSheet((current) => ({ ...current, open }))}
      />
      <VersionsSheet
        open={versionsOpen}
        onOpenChange={setVersionsOpen}
        meetingId={meeting.id}
        versions={meeting.versions}
        viewing={viewing}
        canEdit={meeting.canEdit}
        timeZone={timeZone}
        onView={(number) => {
          setEditing(false);
          setViewing(number);
        }}
      />
      {current && (
        <RestoreConfirm
          meetingId={meeting.id}
          number={restoring}
          current={current.number}
          onClose={() => setRestoring(null)}
          onRestored={() => setViewing(null)}
        />
      )}
      {meeting.canShare && (
        <ShareDialog
          open={shareOpen}
          onOpenChange={setShareOpen}
          meetingId={meeting.id}
          colleagues={meeting.colleagues}
          selfId={selfId}
        />
      )}
    </div>
  );
}

function Header({ meeting, timeZone }: { meeting: MeetingViewData; timeZone: string }) {
  const t = useTranslations("Meeting");
  const status = useTranslations("Agenda.status");
  const locale = useLocale() as AppLocale;
  const startAt = meeting.startAt ? new Date(meeting.startAt) : null;
  const endAt = meeting.endAt ? new Date(meeting.endAt) : null;
  const shown = meeting.status === "SCHEDULED" ? "WAITING_ROOM" : meeting.status;

  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      <ZoneKicker zone="meeting" className="mb-0" />
      <div className="flex flex-wrap items-center gap-2.5">
        <h1 className="text-display break-words max-md:text-[26px] max-md:leading-8">
          {meeting.title}
        </h1>
        <span
          className={cn(
            "inline-flex h-6 items-center gap-1.5 rounded-full border bg-card px-2.5 text-xs font-medium",
            shown === "PROCESSING" && "border-transparent bg-status-tint text-primary",
            shown === "FAILED" && "border-transparent bg-destructive/10 text-destructive",
          )}
        >
          {shown === "READY" && (
            <Check aria-hidden className="size-3 text-success" strokeWidth={2} />
          )}
          {shown === "PROCESSING" && (
            <RefreshCw aria-hidden className="size-3 motion-safe:animate-spin" strokeWidth={2} />
          )}
          {shown === "FAILED" && <CircleAlert aria-hidden className="size-3.5" strokeWidth={2} />}
          {(shown === "WAITING_ROOM" || shown === "RECORDING") && (
            <span
              aria-hidden
              className={cn(
                "size-2 rounded-full",
                shown === "RECORDING" ? "bg-recording motion-safe:animate-pulse" : "bg-warning",
              )}
            />
          )}
          {status(shown)}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-x-[18px] gap-y-1.5 text-[13px] text-muted-foreground">
        {startAt && (
          <span className="inline-flex items-center gap-1.5">
            <Calendar aria-hidden className="size-3.5" strokeWidth={1.5} />
            {formatMeetingDay(startAt, locale, timeZone)}
          </span>
        )}
        {startAt && (
          <span className="inline-flex items-center gap-1.5">
            <Clock aria-hidden className="size-3.5" strokeWidth={1.5} />
            <span className="font-mono">
              {formatTime(startAt, locale, timeZone)}
              {endAt && ` – ${formatTime(endAt, locale, timeZone)}`}
            </span>
            {meeting.recordedMinutes > 0 && (
              <> · {t("recorded", { minutes: meeting.recordedMinutes })}</>
            )}
          </span>
        )}
        <span className="inline-flex items-center gap-1.5">
          <Video aria-hidden className="size-3.5" strokeWidth={1.5} />
          {PLATFORM[meeting.platform]}
        </span>
        {meeting.participants.length > 0 && (
          <span className="inline-flex items-center gap-1.5">
            <Users aria-hidden className="size-3.5" strokeWidth={1.5} />
            {t("participantsCount", { count: meeting.participants.length })}
          </span>
        )}
        <ProjectInfo meeting={meeting} />
      </div>
      {meeting.sharedBy && (
        <span className="text-[13px] text-muted-foreground">
          {t("sharedBy", { name: meeting.sharedBy })}
        </span>
      )}
    </div>
  );
}

/**
 * The meeting's project: the link (opens that project's History) and, for those who can edit, the
 * selector (meetings sent by link get their project here).
 */
function ProjectInfo({ meeting }: { meeting: MeetingViewData }) {
  const t = useTranslations("Meeting");
  const noticeId = useId();
  const toasts = useTranslations("Toasts");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [asked, setAsked] = useState<AskedProject | null>(null);

  const choose = (projectId: string) =>
    startTransition(async () => {
      const result = await setMeetingProjectAction({ meetingId: meeting.id, projectId }).catch(
        () => null,
      );
      if (!result?.ok) {
        showToast("error", toasts("saveFailed.title"), toasts("saveFailed.description"));
        return;
      }
      showToast("success", t("summaryToasts.projectSaved.title"));
      router.refresh();
      // Summary already done: the project questions (generate again, auto-sharing).
      if (result.questions)
        setAsked({ meetingId: meeting.id, projectId, questions: result.questions });
    });

  const link = meeting.project && (
    <Link
      href={{ pathname: "/history", query: { projeto: meeting.project.code } }}
      className="inline-flex items-center gap-1.5 text-primary hover:text-primary/80"
    >
      <Folder aria-hidden className="size-3.5" strokeWidth={1.5} />
      {meeting.project.name}
    </Link>
  );
  if (!meeting.canEdit) return link || null;

  return (
    <span className="inline-flex items-center gap-1.5">
      {link || (
        <span className="inline-flex items-center gap-1.5">
          <Folder aria-hidden className="size-3.5" strokeWidth={1.5} />
          {t("project.none")}
        </span>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger
          disabled={pending}
          aria-label={t("project.change")}
          className="inline-flex items-center gap-0.5 rounded-sm text-primary outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/30"
        >
          {!meeting.project && <>· {t("project.choose")}</>}
          <ChevronDown aria-hidden className="size-3.5" strokeWidth={1.5} />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          aria-describedby={noticeId}
          className="max-h-80 max-w-80 overflow-y-auto"
        >
          {/* Without versions, the sharing rules will still run with the chosen project. */}
          <p id={noticeId} className="px-2 py-1.5 text-xs text-muted-foreground">
            {t("project.manager")}
            {meeting.versions.length === 0 && ` ${t("project.sharing")}`}
          </p>
          <DropdownMenuRadioGroup value={meeting.project?.id ?? ""} onValueChange={choose}>
            {meeting.projects.map((p) => (
              <DropdownMenuRadioItem key={p.id} value={p.id}>
                <span className="font-mono text-xs text-muted-foreground">{p.code}</span>
                {p.name}
              </DropdownMenuRadioItem>
            ))}
            {meeting.canUnsetProject && (
              <DropdownMenuRadioItem value="">{t("project.remove")}</DropdownMenuRadioItem>
            )}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {asked && <ProjectQuestionsDialog asked={asked} onDone={() => setAsked(null)} />}
    </span>
  );
}

function Tabs({
  tabs,
  tab,
  onTab,
  right,
}: {
  tabs: Tab[];
  tab: Tab;
  onTab: (tab: Tab) => void;
  right: React.ReactNode;
}) {
  const t = useTranslations("Meeting");
  const refs = useRef<Record<Tab, HTMLButtonElement | null>>({
    summary: null,
    personal: null,
    transcript: null,
  });

  // Left and right arrows switch tabs (ARIA tabs pattern).
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const next =
      tabs[(tabs.indexOf(tab) + (event.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length]!;
    onTab(next);
    refs.current[next]?.focus();
  };

  return (
    <div
      data-tour="meeting-summary"
      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b px-6 max-md:gap-y-0 max-md:px-4"
    >
      <div
        role="tablist"
        aria-label={t("contentLabel")}
        className="flex gap-6 max-md:gap-5"
        onKeyDown={onKeyDown}
      >
        {tabs.map((id) => (
          <button
            key={id}
            ref={(el) => {
              refs.current[id] = el;
            }}
            id={`tab-${id}`}
            data-tour={id === "personal" ? "meeting-personal" : undefined}
            type="button"
            role="tab"
            aria-selected={tab === id}
            aria-controls={`panel-${id}`}
            tabIndex={tab === id ? 0 : -1}
            onClick={() => onTab(id)}
            className={cn(
              "-mb-px h-[52px] border-b-2 px-0.5 text-sm max-md:whitespace-nowrap outline-none transition-colors duration-(--duration-fast) focus-visible:ring-3 focus-visible:ring-ring/30",
              tab === id
                ? "border-primary font-semibold text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t(`tabs.${id}`)}
          </button>
        ))}
      </div>
      {right}
    </div>
  );
}

/** No summary yet: being prepared, or failed (with "Regenerate"). */
function SummaryPending({ meeting }: { meeting: MeetingViewData }) {
  const t = useTranslations("Meeting");
  if (meeting.summaryState === "FAILED") return <SummaryFailed meeting={meeting} />;
  return (
    <Notice
      icon={<RefreshCw aria-hidden className="size-5 motion-safe:animate-spin" strokeWidth={1.5} />}
      title={t("summaryPending.title")}
      description={t("summaryPending.description")}
    />
  );
}

/** "Shared with": colleagues on the platform and emails; "Manage" opens the sharing window. */
function SharedWith({ meeting, onManage }: { meeting: MeetingViewData; onManage: () => void }) {
  const t = useTranslations("Meeting.sharing");
  return (
    <section
      aria-labelledby="shared-h"
      className="flex flex-col gap-3 rounded-lg border bg-card shadow-card px-5 py-4"
    >
      <div className="flex items-center justify-between">
        <h2 id="shared-h" className="text-sm font-semibold">
          {t("title")}
        </h2>
        {meeting.canShare && (
          <button
            type="button"
            onClick={onManage}
            className="rounded-sm text-[13px] font-medium text-primary outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/30"
          >
            {t("manage")}
          </button>
        )}
      </div>
      {meeting.sharedWith.length === 0 && (
        <p className="text-[13px] text-muted-foreground">{t("empty")}</p>
      )}
      <ul className="flex flex-col gap-3">
        {meeting.sharedWith.map((s) => (
          <li key={s.key} className="flex items-center gap-2.5">
            {s.kind === "member" ? (
              <Avatar name={s.label} className="size-7 bg-secondary text-[11px] text-primary" />
            ) : (
              <span
                aria-hidden
                className="inline-flex size-7 items-center justify-center rounded-full bg-secondary text-muted-foreground"
              >
                <Mail className="size-3.5" strokeWidth={1.5} />
              </span>
            )}
            <span className="flex min-w-0 flex-col">
              <span className="truncate text-sm">{s.label}</span>
              <span className="text-xs text-muted-foreground">
                {s.kind === "member" ? t("onPlatform") : t("byEmail")}
              </span>
            </span>
          </li>
        ))}
      </ul>
      {!meeting.canShare && (
        <p className="border-t pt-3 text-xs text-muted-foreground">{t("outsiderNote")}</p>
      )}
    </section>
  );
}

function SummaryFailed({ meeting }: { meeting: MeetingViewData }) {
  const t = useTranslations("Meeting");
  const toasts = useTranslations("Toasts");
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const retry = () =>
    startTransition(async () => {
      const result = await regenerateSummaryAction(meeting.id).catch(() => null);
      if (!result?.ok) {
        showToast("error", toasts("saveFailed.title"), toasts("saveFailed.description"));
        return;
      }
      showToast("success", t("regenToast.title"), t("regenToast.description"));
      router.refresh();
    });

  return (
    <Notice
      icon={<CircleAlert aria-hidden className="size-5" strokeWidth={1.5} />}
      title={t("summaryFailed.title")}
      description={meeting.canEdit ? t("summaryFailed.canRetry") : t("summaryFailed.cannotRetry")}
      tone="destructive"
    >
      {meeting.canEdit && (
        <Button
          type="button"
          variant="outline"
          className="h-9 gap-2 px-3"
          disabled={pending}
          aria-busy={pending}
          onClick={retry}
        >
          <RefreshCw
            aria-hidden
            className={cn("size-4", pending && "motion-safe:animate-spin")}
            strokeWidth={1.5}
          />
          {pending ? t("summaryFailed.retrying") : t("summaryFailed.retry")}
        </Button>
      )}
    </Notice>
  );
}

function NotReady({ meeting }: { meeting: MeetingViewData }) {
  const t = useTranslations("Meeting");
  const reasons = useTranslations("Shell.notifications.reasons");
  const failed = meeting.status === "FAILED";
  return (
    <Notice
      icon={
        failed ? (
          <CircleAlert aria-hidden className="size-5" strokeWidth={1.5} />
        ) : (
          <RefreshCw aria-hidden className="size-5 motion-safe:animate-spin" strokeWidth={1.5} />
        )
      }
      title={failed ? t("notReady.failed") : t("summaryPending.title")}
      description={
        failed
          ? reasons((meeting.failureCode ?? "other") as "other", { minutes: 10 })
          : meeting.status === "PROCESSING"
            ? t("summaryPending.description")
            : t("notReady.description")
      }
      tone={failed ? "destructive" : "default"}
    />
  );
}

function Notice({
  icon,
  title,
  description,
  tone = "default",
  children,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  tone?: "default" | "destructive";
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-10 text-center" role="status">
      <span
        aria-hidden
        className={cn(
          "inline-flex size-10 items-center justify-center rounded-full",
          tone === "destructive"
            ? "bg-destructive/10 text-destructive"
            : "bg-status-tint text-primary",
        )}
      >
        {icon}
      </span>
      <h3 className="text-base font-semibold">{title}</h3>
      <p className="max-w-[480px] text-muted-foreground">{description}</p>
      {children}
    </div>
  );
}

function TranscriptPanel({
  segments,
  focus,
}: {
  segments: MeetingViewData["segments"];
  focus: { startMs: number; at: number } | null;
}) {
  const t = useTranslations("Meeting.transcript");
  const [query, setQuery] = useState("");
  // Highlight of the minute opened from a decision: fades after a few seconds.
  const [faded, setFaded] = useState<number | null>(null);
  const rows = useRef(new Map<number, HTMLDivElement>());

  const shown = useMemo(() => {
    const q = fold(query.trim());
    if (!q) return segments;
    return segments.filter((s) => fold(s.text).includes(q) || fold(s.speaker).includes(q));
  }, [segments, query]);

  // The utterance of that minute (or the one in progress at that minute).
  const target = useMemo(
    () =>
      focus
        ? (segments.find((s) => s.startMs === focus.startMs) ??
          segments.findLast((s) => s.startMs <= focus.startMs))
        : undefined,
    [focus, segments],
  );
  const highlight = target && focus && faded !== focus.at ? target.position : null;

  // Coming from a decision: opens at that minute's utterance, highlighted for a moment.
  useEffect(() => {
    if (!target || !focus) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const frame = requestAnimationFrame(() =>
      rows.current.get(target.position)?.scrollIntoView({
        block: "center",
        behavior: reduce ? "auto" : "smooth",
      }),
    );
    const timer = setTimeout(() => setFaded(focus.at), 2400);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [target, focus]);

  if (segments.length === 0) {
    return <p className="px-6 py-6 text-muted-foreground">{t("empty")}</p>;
  }

  return (
    <div className="flex flex-col gap-2 px-6 pt-5 pb-6 max-md:px-4 max-md:pt-4">
      <div className="mb-2 flex h-10 items-center gap-2 rounded-md border border-input px-3 text-muted-foreground focus-within:ring-3 focus-within:ring-ring/30">
        <Search aria-hidden className="size-4" strokeWidth={1.5} />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          aria-label={t("search")}
          placeholder={t("search")}
          className="h-full flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
        />
      </div>
      {shown.map((segment) => (
        <div
          key={segment.position}
          ref={(el) => {
            if (el) rows.current.set(segment.position, el);
            else rows.current.delete(segment.position);
          }}
          data-testid="transcript-line"
          data-highlighted={highlight === segment.position || undefined}
          className={cn(
            "-mx-3 grid grid-cols-[32px_minmax(0,1fr)] gap-3 rounded-md px-3 py-2.5 transition-colors duration-400",
            highlight === segment.position && "bg-status-tint",
          )}
        >
          <Avatar name={segment.speaker} className="bg-secondary text-primary" />
          <div>
            <div className="flex items-baseline gap-2">
              <span className="text-sm font-medium">{segment.speaker}</span>
              <span className="font-mono text-xs text-muted-foreground">
                {clock(segment.startMs)}
              </span>
            </div>
            <p className="mt-0.5 max-w-[72ch] text-[15px] leading-6">
              <Marked text={segment.text} query={query} />
            </p>
          </div>
        </div>
      ))}
      {shown.length === 0 && <p className="text-muted-foreground">{t("noMatch")}</p>}
    </div>
  );
}

/** The text with the search highlighted (ignoring accents and case). */
function Marked({ text, query }: { text: string; query: string }) {
  const q = fold(query.trim());
  if (!q) return <>{text}</>;
  // The accent-free text has the same length when each letter loses only its accent.
  const folded = fold(text);
  if (folded.length !== text.length) return <>{text}</>;
  const parts: React.ReactNode[] = [];
  let from = 0;
  for (let at = folded.indexOf(q); at !== -1; at = folded.indexOf(q, at + q.length)) {
    parts.push(text.slice(from, at));
    parts.push(
      <mark key={at} className="rounded-sm bg-warning/25 text-foreground">
        {text.slice(at, at + q.length)}
      </mark>,
    );
    from = at + q.length;
  }
  parts.push(text.slice(from));
  return <>{parts}</>;
}

function TasksCard({
  meeting,
  today,
  onCreate,
  onEdit,
}: {
  meeting: MeetingViewData;
  today: IsoDate;
  onCreate: () => void;
  onEdit: (task: MeetingTask) => void;
}) {
  const t = useTranslations("Meeting.tasks");
  const done = meeting.tasks.filter((task) => task.status === "DONE").length;
  return (
    <section
      aria-labelledby="tasks-h"
      className="overflow-hidden rounded-lg border bg-card shadow-card"
    >
      <div className="flex h-[53px] items-center justify-between gap-3 px-6 max-md:px-4">
        <div className="flex items-center gap-2">
          <h2 id="tasks-h" className="text-sm font-semibold">
            {t("title")}
          </h2>
          <span className="font-mono text-xs text-muted-foreground">
            {done}/{meeting.tasks.length}
          </span>
        </div>
        {meeting.canCreateTask && (
          <Button
            type="button"
            variant="outline"
            className="h-8 gap-1.5 px-2.5 text-[13px]"
            onClick={onCreate}
          >
            <Plus aria-hidden className="size-3.5" strokeWidth={1.5} />
            {t("create")}
          </Button>
        )}
      </div>
      {meeting.tasks.length === 0 && (
        <p className="border-t px-6 py-4 text-sm max-md:px-4 text-muted-foreground">{t("empty")}</p>
      )}
      <ul>
        {meeting.tasks.map((task) => (
          <TaskRow key={task.id} task={task} today={today} onEdit={() => onEdit(task)} />
        ))}
      </ul>
    </section>
  );
}

function TaskRow({
  task,
  today,
  onEdit,
}: {
  task: MeetingTask;
  today: IsoDate;
  onEdit: () => void;
}) {
  const t = useTranslations("Meeting.tasks");
  const toasts = useTranslations("Toasts");
  const locale = useLocale() as AppLocale;
  const router = useRouter();
  // Changes on screen right away; when the page comes back from the server, the stored state takes
  // over.
  const [done, setDone] = useOptimistic(task.status === "DONE");
  const [, startTransition] = useTransition();

  const toggle = (checked: boolean) =>
    startTransition(async () => {
      setDone(checked);
      const result = await setTaskDoneAction(task.id, checked).catch(() => null);
      if (!result?.ok) {
        showToast("error", toasts("saveFailed.title"), toasts("saveFailed.description"));
        return;
      }
      router.refresh();
    });

  const state = task.dueDate ? dueState(task.dueDate, today) : null;
  const due = done
    ? t("done")
    : !task.dueDate
      ? t("noDue")
      : state === "today"
        ? t("today")
        : state === "tomorrow"
          ? t("tomorrow")
          : state === "overdue"
            ? t("overdue", {
                date: formatShortDate(
                  new Date(`${task.dueDate}T12:00:00Z`),
                  locale,
                  new Date(`${today}T12:00:00Z`),
                  "UTC",
                ),
              })
            : formatDueDay(task.dueDate, locale, today);

  return (
    <li
      data-testid="meeting-task"
      // On a phone the due date goes under the text.
      className="grid grid-cols-[18px_minmax(0,1fr)_24px_88px] items-center gap-3 border-t px-6 py-3 max-md:grid-cols-[18px_minmax(0,1fr)_24px] max-md:items-start max-md:gap-y-1 max-md:px-4"
    >
      <Checkbox
        checked={done}
        disabled={!task.canUpdate}
        aria-label={t("markDone", { task: task.text })}
        onCheckedChange={(value) => toggle(value === true)}
      />
      <span className="flex min-w-0 flex-col gap-0.5">
        {task.canUpdate ? (
          <button
            type="button"
            onClick={onEdit}
            className={cn(
              "rounded-sm text-left text-sm outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/30",
              done && "text-muted-foreground line-through",
            )}
          >
            {task.text}
          </button>
        ) : (
          <span className={cn("text-sm", done && "text-muted-foreground line-through")}>
            {task.text}
          </span>
        )}
        {task.notes && (
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <MessageSquare aria-hidden className="size-3 shrink-0" strokeWidth={1.5} />
            <span className="sr-only">{t("notes")}: </span>
            <span className="truncate">{task.notes}</span>
          </span>
        )}
        {task.mentionedName && (
          <span className="text-xs text-muted-foreground">
            {t("mentioned", { name: task.mentionedName })}
          </span>
        )}
      </span>
      <span title={task.ownerName}>
        <Avatar name={task.ownerName} className="size-6 bg-secondary text-[11px] text-primary" />
        <span className="sr-only">{task.ownerName}</span>
      </span>
      <span
        className={cn(
          "text-right text-xs text-muted-foreground max-md:col-start-2 max-md:text-left",
          !done && (state === "today" || state === "tomorrow") && "font-medium text-warning",
          !done && state === "overdue" && "font-medium text-destructive",
        )}
      >
        {due}
      </span>
    </li>
  );
}

function Participants({ meeting }: { meeting: MeetingViewData }) {
  const t = useTranslations("Meeting");
  return (
    <section
      aria-labelledby="people-h"
      className="flex flex-col gap-3 rounded-lg border bg-card shadow-card px-5 py-4"
    >
      <h2 id="people-h" className="text-sm font-semibold">
        {t("people")}
      </h2>
      <ul className="flex flex-col gap-3">
        {meeting.participants.map((person) => (
          <li key={person.key} className="flex items-center gap-2.5">
            <Avatar name={person.name} className="size-7 bg-secondary text-[11px] text-primary" />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-sm">{person.name}</span>
              {person.detail && (
                <span className="truncate text-xs text-muted-foreground">{person.detail}</span>
              )}
              {person.original && (
                <span className="truncate text-xs text-muted-foreground">
                  {t("participantMatch.original", { name: person.original })}
                </span>
              )}
              {person.id && person.canAssociate && (
                <span>
                  <AssociateMenu
                    meetingId={meeting.id}
                    participantId={person.id}
                    name={person.name}
                    colleagues={meeting.associable}
                  />
                </span>
              )}
              {person.id && person.canDissociate && (
                <span>
                  <DissociateButton
                    meetingId={meeting.id}
                    participantId={person.id}
                    name={person.name}
                  />
                </span>
              )}
            </span>
            {person.sentBot && (
              <span className="shrink-0 rounded-full bg-secondary px-2 py-0.5 text-[11px] text-muted-foreground">
                {t("sentBot")}
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
