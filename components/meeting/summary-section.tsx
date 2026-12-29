"use client";

import { useState, useTransition } from "react";
import { History, PenLine, Plus, Sparkles, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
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
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useRouter } from "@/i18n/navigation";
import type { AppLocale } from "@/i18n/routing";
import { formatStamp } from "@/lib/format/dates";
import { cn } from "@/lib/utils";
import {
  addNoteAction,
  editNoteAction,
  removeNoteAction,
  saveSummaryEditAction,
  type SummaryActionResult,
} from "@/server/actions/summary";
import type { VersionView } from "@/server/data/meeting-detail";

// General summary: the bar (who made the version, Versions, Edit), the reading view with decisions
// and notes, and editing in a single text box with the decisions. Every save creates a new version.

/** hh:mm:ss since the start of the recording. */
export function clock(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
}

const EDIT_FORM = "summary-edit";

/** What to show to the right of the tabs, in Summary (on a phone, in a line below them). */
export function SummaryToolbar({
  current,
  versionsCount,
  editing,
  saving,
  canEdit,
  timeZone,
  onVersions,
  onEdit,
  onCancel,
}: {
  current: VersionView;
  versionsCount: number;
  editing: boolean;
  saving: boolean;
  canEdit: boolean;
  timeZone: string;
  onVersions: () => void;
  onEdit: () => void;
  onCancel: () => void;
}) {
  const t = useTranslations("Meeting");
  const locale = useLocale() as AppLocale;

  if (editing) {
    return (
      <div className="flex items-center gap-2 py-2 max-md:w-full max-md:flex-wrap max-md:justify-end max-md:gap-1 max-md:border-t">
        <span className="mr-1 inline-flex items-center gap-1.5 text-xs font-medium text-primary max-md:w-full">
          <PenLine aria-hidden className="size-3.5" strokeWidth={1.5} />
          {t("summaryHeader.editing")}
        </span>
        <Button
          type="button"
          variant="ghost"
          className="h-8 px-3 max-md:h-9 max-md:px-2"
          onClick={onCancel}
        >
          {t("summaryHeader.cancel")}
        </Button>
        <SubmitButton
          form={EDIT_FORM}
          pending={saving}
          pendingLabel={t("summaryHeader.saving")}
          className="h-8 w-auto px-3 text-[13px]"
        >
          {t("summaryHeader.save")}
        </SubmitButton>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2 max-md:w-full max-md:border-t">
      <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
        {current.author ? (
          <>
            <PenLine aria-hidden className="size-3.5" strokeWidth={1.5} />
            {t("summaryHeader.editedBy", {
              name: current.author,
              when: formatStamp(new Date(current.createdAt), locale, new Date(), timeZone),
            })}
          </>
        ) : (
          <>
            <Sparkles aria-hidden className="size-3.5" strokeWidth={1.5} />
            {t("generated")}
          </>
        )}
      </span>
      <Button
        type="button"
        variant="outline"
        className="h-8 gap-1.5 px-2.5 text-[13px] max-md:h-9"
        onClick={onVersions}
      >
        <History aria-hidden className="size-3.5" strokeWidth={1.5} />
        {t("summaryHeader.versions", { count: versionsCount })}
      </Button>
      {canEdit && (
        <Button
          type="button"
          variant="outline"
          className="h-8 gap-1.5 px-2.5 text-[13px] max-md:h-9"
          onClick={onEdit}
        >
          <PenLine aria-hidden className="size-3.5" strokeWidth={1.5} />
          {t("summaryHeader.edit")}
        </Button>
      )}
    </div>
  );
}

/** Reading a version: paragraphs, decisions and notes (and "Add note" on the current one). */
export function SummaryRead({
  meetingId,
  version,
  isCurrent,
  canEdit,
  canOpenTranscript,
  timeZone,
  onOpenAt,
  banner,
}: {
  meetingId: string;
  version: VersionView;
  isCurrent: boolean;
  canEdit: boolean;
  canOpenTranscript: boolean;
  timeZone: string;
  onOpenAt: (startMs: number) => void;
  banner?: React.ReactNode;
}) {
  const t = useTranslations("Meeting");
  const locale = useLocale() as AppLocale;

  return (
    <div className="flex flex-col gap-6 p-6 max-md:p-4">
      {banner}
      {version.paragraphs.length > 0 ? (
        <div className="flex flex-col gap-3">
          {version.paragraphs.map((paragraph, i) => (
            <p key={i} className="max-w-[72ch] text-[15px] leading-6">
              {paragraph}
            </p>
          ))}
        </div>
      ) : (
        <p className="text-muted-foreground">{t("summaryEmpty")}</p>
      )}

      <div className="flex flex-col gap-1" data-tour="meeting-decisions">
        <h3 className="mb-1 text-sm font-semibold">{t("decisions")}</h3>
        {version.decisions.length === 0 && (
          <p className="text-sm text-muted-foreground">{t("noDecisions")}</p>
        )}
        <ol className="flex flex-col">
          {version.decisions.map((decision, i) => {
            const meta = [
              decision.speaker,
              decision.origin === "EDITED" && decision.by
                ? t("decision.editedBy", { name: decision.by })
                : null,
              decision.origin === "ADDED" && decision.by
                ? t("decision.addedBy", { name: decision.by })
                : null,
            ].filter(Boolean);
            return (
              <li key={i} className="grid grid-cols-[20px_minmax(0,1fr)] gap-2 py-1.5">
                <span
                  aria-hidden
                  className="mt-0.5 inline-flex size-5 items-center justify-center rounded-full bg-status-tint text-[11px] font-semibold text-primary"
                >
                  {i + 1}
                </span>
                <div className="flex flex-col gap-0.5">
                  <span className="text-[15px] leading-6">{decision.text}</span>
                  {(meta.length > 0 || decision.startMs !== null) && (
                    <span className="text-xs text-muted-foreground">
                      {meta.join(" · ")}
                      {meta.length > 0 && decision.startMs !== null && " · "}
                      {decision.startMs !== null &&
                        (canOpenTranscript ? (
                          <button
                            type="button"
                            onClick={() => onOpenAt(decision.startMs!)}
                            aria-label={t("goTs", { ts: clock(decision.startMs) })}
                            className="relative rounded-sm font-mono text-xs text-primary outline-none after:absolute after:-inset-x-2 after:-inset-y-2.5 md:after:hidden hover:underline focus-visible:ring-3 focus-visible:ring-ring/30"
                          >
                            {clock(decision.startMs)}
                          </button>
                        ) : (
                          <span className="font-mono">{clock(decision.startMs)}</span>
                        ))}
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      </div>

      {version.notes.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">{t("notes.title")}</h3>
          {version.notes.map((note, i) => (
            <NoteItem
              key={`${version.number}-${i}`}
              meetingId={meetingId}
              baseNumber={version.number}
              index={i}
              note={note}
              // Edit and remove only on the current version; old ones are read-only.
              canEdit={isCurrent && note.canEdit}
              canRemove={isCurrent && note.canRemove}
              stamp={formatStamp(new Date(note.at), locale, new Date(), timeZone)}
            />
          ))}
        </div>
      )}

      {isCurrent && canEdit && <AddNote meetingId={meetingId} baseNumber={version.number} />}
    </div>
  );
}

/** Toast for the result of a note action (conflict: someone else saved meanwhile). */
function useNoteResult() {
  const t = useTranslations("Meeting");
  const toasts = useTranslations("Toasts");
  const router = useRouter();
  return (result: SummaryActionResult | null, done: "noteEdited" | "noteRemoved") => {
    if (!result?.ok) {
      if (result?.error === "conflict") {
        showToast(
          "error",
          t("summaryToasts.conflict.title"),
          t("summaryToasts.conflict.description"),
        );
      } else {
        showToast("error", toasts("saveFailed.title"), toasts("saveFailed.description"));
      }
      router.refresh();
      return false;
    }
    showToast(
      "success",
      t(`summaryToasts.${done}.title`),
      t(`summaryToasts.${done}.description`, { n: result.number! }),
    );
    router.refresh();
    return true;
  };
}

/** A note: its author can edit and remove it; the admin and the PM can remove it. */
function NoteItem({
  meetingId,
  baseNumber,
  index,
  note,
  canEdit,
  canRemove,
  stamp,
}: {
  meetingId: string;
  baseNumber: number;
  index: number;
  note: VersionView["notes"][number];
  canEdit: boolean;
  canRemove: boolean;
  stamp: string;
}) {
  const t = useTranslations("Meeting");
  const finish = useNoteResult();
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [text, setText] = useState(note.text);
  const [pending, startTransition] = useTransition();
  const fieldId = `note-edit-${index}`;

  const save = (event: React.FormEvent) => {
    event.preventDefault();
    if (!text.trim()) {
      showToast(
        "error",
        t("summaryToasts.noteEmpty.title"),
        t("summaryToasts.noteEmpty.description"),
      );
      return;
    }
    startTransition(async () => {
      const result = await editNoteAction({ meetingId, baseNumber, index, text }).catch(() => null);
      if (result && !result.ok && result.error === "noChange") {
        setEditing(false);
        return;
      }
      if (finish(result, "noteEdited")) setEditing(false);
    });
  };

  const remove = () =>
    startTransition(async () => {
      const result = await removeNoteAction({ meetingId, baseNumber, index }).catch(() => null);
      setConfirming(false);
      finish(result, "noteRemoved");
    });

  if (editing) {
    return (
      <form onSubmit={save} className="flex flex-col gap-2">
        <Label htmlFor={fieldId} className="sr-only">
          {t("notes.title")}
        </Label>
        <Textarea
          id={fieldId}
          rows={3}
          autoFocus
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="ghost"
            className="h-9 px-3"
            onClick={() => {
              setText(note.text);
              setEditing(false);
            }}
          >
            {t("notes.cancel")}
          </Button>
          <SubmitButton
            pending={pending}
            pendingLabel={t("notes.saving")}
            className="h-9 w-auto px-3.5 text-sm"
          >
            {t("notes.save")}
          </SubmitButton>
        </div>
      </form>
    );
  }

  return (
    <div
      data-testid="summary-note"
      className="rounded-r-md border-l-2 border-primary bg-muted/40 px-3 py-2.5"
    >
      <p className="text-sm whitespace-pre-wrap">{note.text}</p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-xs text-muted-foreground">
          {note.by} · {stamp}
          {note.edited && ` · ${t("notes.edited")}`}
        </span>
        {canEdit && (
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="rounded-sm text-xs font-medium text-primary outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/30"
          >
            {t("notes.edit")}
          </button>
        )}
        {canRemove && (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            className="rounded-sm text-xs font-medium text-primary outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/30"
          >
            {t("notes.remove")}
          </button>
        )}
      </div>
      <AlertDialog open={confirming} onOpenChange={(open) => !open && setConfirming(false)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("notes.confirmRemove.title")}</AlertDialogTitle>
            <AlertDialogDescription>{t("notes.confirmRemove.description")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>
              {t("notes.confirmRemove.cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={pending}
              onClick={(event) => {
                event.preventDefault();
                remove();
              }}
            >
              {t("notes.confirmRemove.confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function AddNote({ meetingId, baseNumber }: { meetingId: string; baseNumber: number }) {
  const t = useTranslations("Meeting");
  const toasts = useTranslations("Toasts");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [pending, startTransition] = useTransition();

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 self-start rounded-sm text-sm font-medium text-primary outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/30"
      >
        <Plus aria-hidden className="size-4" strokeWidth={1.5} />
        {t("notes.add")}
      </button>
    );
  }

  const save = (event: React.FormEvent) => {
    event.preventDefault();
    if (!text.trim()) {
      showToast(
        "error",
        t("summaryToasts.noteEmpty.title"),
        t("summaryToasts.noteEmpty.description"),
      );
      return;
    }
    startTransition(async () => {
      const result = await addNoteAction({ meetingId, baseNumber, text }).catch(() => null);
      if (!result?.ok) {
        if (result?.error === "conflict") {
          showToast(
            "error",
            t("summaryToasts.conflict.title"),
            t("summaryToasts.conflict.description"),
          );
          router.refresh();
        } else {
          showToast("error", toasts("saveFailed.title"), toasts("saveFailed.description"));
        }
        return;
      }
      showToast(
        "success",
        t("summaryToasts.note.title"),
        t("summaryToasts.note.description", { n: result.number! }),
      );
      setText("");
      setOpen(false);
      router.refresh();
    });
  };

  return (
    <form onSubmit={save} className="flex flex-col gap-2">
      <Label htmlFor="note-text">{t("notes.title")}</Label>
      <Textarea
        id="note-text"
        rows={3}
        autoFocus
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder={t("notes.placeholder")}
      />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" className="h-9 px-3" onClick={() => setOpen(false)}>
          {t("notes.cancel")}
        </Button>
        <SubmitButton
          pending={pending}
          pendingLabel={t("notes.saving")}
          className="h-9 w-auto px-3.5 text-sm"
        >
          {t("notes.save")}
        </SubmitButton>
      </div>
    </form>
  );
}

/** Editing: the text in a single box and the decisions, one per line. */
export function SummaryEditor({
  meetingId,
  current,
  onSaving,
  onDone,
}: {
  meetingId: string;
  current: VersionView;
  onSaving: (saving: boolean) => void;
  onDone: () => void;
}) {
  const t = useTranslations("Meeting");
  const toasts = useTranslations("Toasts");
  const router = useRouter();
  const [text, setText] = useState(current.paragraphs.join("\n\n"));
  const [decisions, setDecisions] = useState(
    current.decisions.map((d, index) => ({
      key: `d${index}`,
      index: index as number | null,
      text: d.text,
    })),
  );
  const [, startTransition] = useTransition();
  let added = 0;

  const save = (event: React.FormEvent) => {
    event.preventDefault();
    onSaving(true);
    startTransition(async () => {
      const result = await saveSummaryEditAction({
        meetingId,
        baseNumber: current.number,
        text,
        decisions: decisions.map(({ index, text }) => ({ index, text })),
      }).catch(() => null);
      onSaving(false);
      if (!result?.ok) {
        if (result?.error === "noChange") {
          showToast(
            "success",
            t("summaryToasts.noChange.title"),
            t("summaryToasts.noChange.description"),
          );
          onDone();
        } else if (result?.error === "conflict") {
          showToast(
            "error",
            t("summaryToasts.conflict.title"),
            t("summaryToasts.conflict.description"),
          );
          onDone();
          router.refresh();
        } else {
          showToast("error", toasts("saveFailed.title"), toasts("saveFailed.description"));
        }
        return;
      }
      showToast(
        "success",
        t("summaryToasts.saved.title"),
        t("summaryToasts.saved.description", { n: result.number! }),
      );
      onDone();
      router.refresh();
    });
  };

  return (
    <form id={EDIT_FORM} onSubmit={save} className="flex flex-col gap-6 p-6 max-md:p-4">
      <label htmlFor="summary-text" className="sr-only">
        {t("editor.label")}
      </label>
      <Textarea
        id="summary-text"
        autoFocus
        rows={Math.max(6, text.split("\n").length + 2)}
        value={text}
        onChange={(event) => setText(event.target.value)}
        className="text-[15px] leading-6"
      />

      <div className="flex flex-col gap-1">
        <h3 className="mb-1 text-sm font-semibold">{t("decisions")}</h3>
        <ol className="flex flex-col gap-1">
          {decisions.map((decision, i) => (
            <li
              key={decision.key}
              className="grid grid-cols-[20px_minmax(0,1fr)_28px] items-center gap-2"
            >
              <span
                aria-hidden
                className="inline-flex size-5 items-center justify-center rounded-full bg-status-tint text-[11px] font-semibold text-primary"
              >
                {i + 1}
              </span>
              <Input
                aria-label={t("editor.decisionLabel", { n: i + 1 })}
                placeholder={t("editor.decisionPlaceholder")}
                value={decision.text}
                onChange={(event) =>
                  setDecisions((all) =>
                    all.map((d) =>
                      d.key === decision.key ? { ...d, text: event.target.value } : d,
                    ),
                  )
                }
                className="h-9 border-transparent bg-transparent px-1 text-[15px] shadow-none focus-visible:border-input"
              />
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={t("editor.removeDecision", { n: i + 1 })}
                title={t("editor.removeDecision", { n: i + 1 })}
                className="text-muted-foreground"
                onClick={() => setDecisions((all) => all.filter((d) => d.key !== decision.key))}
              >
                <X aria-hidden className="size-3.5" strokeWidth={1.5} />
              </Button>
            </li>
          ))}
        </ol>
        <button
          type="button"
          onClick={() =>
            setDecisions((all) => [
              ...all,
              { key: `n${Date.now()}-${added++}`, index: null, text: "" },
            ])
          }
          className={cn(
            "mt-1.5 inline-flex items-center gap-1.5 self-start rounded-sm text-sm font-medium text-primary outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/30",
          )}
        >
          <Plus aria-hidden className="size-4" strokeWidth={1.5} />
          {t("editor.addDecision")}
        </button>
      </div>

      <p className="text-xs text-muted-foreground">{t("editor.note")}</p>
    </form>
  );
}
