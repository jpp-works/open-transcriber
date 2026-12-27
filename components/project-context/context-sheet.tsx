"use client";

import { Archive, Download, FileText, LoaderCircle, RotateCcw, Upload } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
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
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import type { AppLocale } from "@/i18n/routing";
import { formatShortDate } from "@/lib/format/dates";
import {
  BRIEF_TEXT_MAX_CHARS,
  DOCUMENT_MAX_BYTES,
  DOCUMENT_TEXT_MAX_CHARS,
  DOCUMENT_TITLE_MAX_CHARS,
} from "@/lib/schemas/project-context";
import {
  editBriefAction,
  loadProjectContextAction,
  retryBriefAction,
  setDocumentArchivedAction,
  writeDocumentAction,
} from "@/server/actions/project-context";
import type { ProjectContext } from "@/server/projects/documents";
import { TemplateSection } from "./template-section";

// "Project context" panel: the project's documents (PDF, Word or typed text) and the brief the AI
// writes from them. Opens in Admin › Projects (admin) and in History filtered by the project (admin
// and that project's PM).

const POLL_MS = 4000;

type Translate = ReturnType<typeof useTranslations<"ProjectContext">>;

/** The text of an error; an unknown code gives the generic message. */
function errorMessage(t: Translate, error: string) {
  const key = `errors.${error}` as "errors.generic";
  return t.has(key) ? t(key) : t("errors.generic");
}

type Pending =
  | { kind: "upload" }
  | { kind: "write" }
  | { kind: "archive"; id: string; name: string }
  | { kind: "restore"; id: string; name: string };

export function ProjectContextSheet({
  projectId,
  open,
  onOpenChange,
  timeZone,
}: {
  projectId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  timeZone: string;
}) {
  const t = useTranslations("ProjectContext");
  const [context, setContext] = useState<ProjectContext | null>(null);
  const [failed, setFailed] = useState(false);

  const reload = useCallback(async () => {
    const result = await loadProjectContextAction({ projectId }).catch(() => null);
    if (result?.ok) {
      setContext(result.context);
      setFailed(false);
    } else {
      setFailed(true);
    }
  }, [projectId]);

  useEffect(() => {
    if (!open) return;
    let live = true;
    loadProjectContextAction({ projectId })
      .catch(() => null)
      .then((result) => {
        if (!live) return;
        if (result?.ok) setContext(result.context);
        setFailed(!result?.ok);
      });
    return () => {
      live = false;
    };
  }, [open, projectId]);

  // While the AI writes, the panel keeps checking whether it has finished.
  const busy = context?.briefState === "PENDING" || context?.briefState === "GENERATING";
  useEffect(() => {
    if (!open || !busy) return;
    const timer = setInterval(() => void reload(), POLL_MS);
    return () => clearInterval(timer);
  }, [open, busy, reload]);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent closeLabel={t("close")} className="w-[560px]">
        <SheetHeader>
          <SheetTitle>{t("title")}</SheetTitle>
          <SheetDescription>
            {context ? `${context.project.code} · ${context.project.name}` : t("subtitle")}
          </SheetDescription>
        </SheetHeader>
        <SheetBody className="gap-8">
          {failed && !context ? (
            <p className="text-muted-foreground">{t("loadError")}</p>
          ) : !context ? (
            <div className="flex items-center gap-2 text-muted-foreground">
              <LoaderCircle
                aria-hidden
                className="size-4 motion-safe:animate-spin"
                strokeWidth={1.5}
              />
              {t("loading")}
            </div>
          ) : (
            <Content context={context} reload={reload} timeZone={timeZone} />
          )}
        </SheetBody>
      </SheetContent>
    </Sheet>
  );
}

function Content({
  context,
  reload,
  timeZone,
}: {
  context: ProjectContext;
  reload: () => Promise<void>;
  timeZone: string;
}) {
  const t = useTranslations("ProjectContext");
  const locale = useLocale() as AppLocale;
  const date = (iso: string) => formatShortDate(new Date(iso), locale, new Date(), timeZone);
  const [pending, setPending] = useState<Pending | null>(null);
  const [writing, setWriting] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [working, startWorking] = useTransition();
  const fileInput = useRef<HTMLInputElement>(null);

  const projectId = context.project.id;
  const active = context.documents.filter((d) => !d.archived);
  const archived = context.documents.filter((d) => d.archived);
  const current = context.briefs[0] ?? null;
  const editedByHand = !!current?.author;

  const fail = (error: string) => showToast("error", t("errors.title"), errorMessage(t, error));

  /** Changes to the documents: with a hand-edited brief, warns first (the AI writes it again). */
  const confirmFirst = (next: Pending) => {
    if (next.kind === "archive" || editedByHand) setPending(next);
    else run(next);
  };

  const run = (next: Pending) => {
    setPending(null);
    if (next.kind === "upload") return fileInput.current?.click();
    if (next.kind === "write") return setWriting(true);
    startWorking(async () => {
      const result = await setDocumentArchivedAction({
        documentId: next.id,
        archived: next.kind === "archive",
      }).catch(() => ({ ok: false as const, error: "generic" as const }));
      if (!result.ok) return fail(result.error);
      showToast("success", next.kind === "archive" ? t("toasts.archived") : t("toasts.restored"));
      await reload();
    });
  };

  const upload = (file: File) => {
    if (file.size > DOCUMENT_MAX_BYTES) return fail("tooBig");
    startWorking(async () => {
      const form = new FormData();
      form.set("file", file);
      const result = await fetch(`/api/projects/${encodeURIComponent(projectId)}/documents`, {
        method: "POST",
        body: form,
      })
        .then((r) => r.json() as Promise<{ ok: boolean; error?: string }>)
        .catch(() => ({ ok: false, error: "generic" }));
      if (!result.ok) return fail(result.error ?? "generic");
      showToast("success", t("toasts.uploaded"));
      await reload();
    });
  };

  return (
    <>
      <section aria-labelledby="context-documents" className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <h3 id="context-documents" className="font-semibold">
            {t("documents.title")}
          </h3>
          {context.canWrite && (
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                className="h-8 gap-1.5 px-3"
                disabled={working}
                onClick={() => confirmFirst({ kind: "write" })}
              >
                <FileText aria-hidden className="size-3.5" strokeWidth={1.5} />
                {t("documents.write")}
              </Button>
              <Button
                type="button"
                className="h-8 gap-1.5 px-3"
                disabled={working}
                aria-busy={working}
                onClick={() => confirmFirst({ kind: "upload" })}
              >
                {working ? (
                  <LoaderCircle
                    aria-hidden
                    className="size-4 motion-safe:animate-spin"
                    strokeWidth={1.5}
                  />
                ) : (
                  <Upload aria-hidden className="size-3.5" strokeWidth={1.5} />
                )}
                {working ? t("documents.working") : t("documents.upload")}
              </Button>
              <input
                ref={fileInput}
                type="file"
                accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                className="hidden"
                aria-label={t("documents.upload")}
                data-testid="context-file"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) upload(file);
                }}
              />
            </div>
          )}
        </div>
        <p className="text-sm text-muted-foreground">{t("documents.help")}</p>

        {writing && (
          <WriteForm
            projectId={projectId}
            onDone={async (saved) => {
              setWriting(false);
              if (saved) await reload();
            }}
          />
        )}

        {active.length === 0 ? (
          <p className="rounded-md border border-dashed px-4 py-6 text-center text-muted-foreground">
            {t("documents.empty")}
          </p>
        ) : (
          <ul className="flex flex-col divide-y rounded-md border">
            {active.map((d) => (
              <DocumentRow
                key={d.id}
                projectId={projectId}
                doc={d}
                date={date(d.createdAt)}
                action={
                  context.canWrite ? (
                    <Button
                      type="button"
                      variant="ghost"
                      className="h-8 gap-1.5 px-2"
                      disabled={working}
                      onClick={() => confirmFirst({ kind: "archive", id: d.id, name: d.name })}
                    >
                      <Archive aria-hidden className="size-3.5" strokeWidth={1.5} />
                      {t("documents.archive")}
                    </Button>
                  ) : null
                }
              />
            ))}
          </ul>
        )}

        {archived.length > 0 && (
          <div className="flex flex-col gap-2">
            <button
              type="button"
              className="self-start text-sm text-primary underline-offset-4 hover:underline"
              aria-expanded={showArchived}
              onClick={() => setShowArchived((v) => !v)}
            >
              {showArchived
                ? t("documents.hideArchived")
                : t("documents.showArchived", { count: archived.length })}
            </button>
            {showArchived && (
              <ul className="flex flex-col divide-y rounded-md border bg-muted/40">
                {archived.map((d) => (
                  <DocumentRow
                    key={d.id}
                    projectId={projectId}
                    doc={d}
                    date={date(d.createdAt)}
                    action={
                      context.canWrite ? (
                        <Button
                          type="button"
                          variant="ghost"
                          className="h-8 gap-1.5 px-2"
                          disabled={working}
                          onClick={() => confirmFirst({ kind: "restore", id: d.id, name: d.name })}
                        >
                          <RotateCcw aria-hidden className="size-3.5" strokeWidth={1.5} />
                          {t("documents.restore")}
                        </Button>
                      ) : null
                    }
                  />
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      <BriefSection context={context} reload={reload} date={date} />

      <TemplateSection context={context} reload={reload} date={date} />

      <AlertDialog open={!!pending} onOpenChange={(v) => !v && setPending(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {pending?.kind === "archive"
                ? t("confirm.archiveTitle", { name: pending.name })
                : t("confirm.rewriteTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {pending?.kind === "archive" && t("confirm.archiveBody")}
              {pending?.kind === "archive" && editedByHand && " "}
              {editedByHand && t("confirm.editedByHand")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("confirm.cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => pending && run(pending)}>
              {pending?.kind === "archive" ? t("confirm.archive") : t("confirm.continue")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function DocumentRow({
  projectId,
  doc,
  date,
  action,
}: {
  projectId: string;
  doc: ProjectContext["documents"][number];
  date: string;
  action: React.ReactNode;
}) {
  const t = useTranslations("ProjectContext");
  return (
    <li className="flex items-center gap-3 px-3 py-2.5">
      <FileText aria-hidden className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.5} />
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium" title={doc.name}>
          {doc.name}
        </div>
        <div className="text-xs text-muted-foreground">
          {t(`documents.kind.${doc.kind}`)} · {t("documents.by", { name: doc.createdBy, date })}
          {doc.truncated && <span className="text-warning"> · {t("documents.truncated")}</span>}
        </div>
      </div>
      {doc.kind !== "TEXT" && (
        <a
          href={`/api/projects/${encodeURIComponent(projectId)}/documents/${encodeURIComponent(doc.id)}`}
          className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
          aria-label={t("documents.download", { name: doc.name })}
          title={t("documents.download", { name: doc.name })}
        >
          <Download aria-hidden className="size-4" strokeWidth={1.5} />
        </a>
      )}
      {action}
    </li>
  );
}

function WriteForm({
  projectId,
  onDone,
}: {
  projectId: string;
  onDone: (saved: boolean) => Promise<void> | void;
}) {
  const t = useTranslations("ProjectContext");
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [saving, startSaving] = useTransition();
  const valid = title.trim().length > 0 && text.trim().length > 0;

  const save = () =>
    startSaving(async () => {
      const result = await writeDocumentAction({ projectId, title, text }).catch(() => ({
        ok: false as const,
        error: "generic" as const,
      }));
      if (!result.ok) {
        showToast("error", t("errors.title"), errorMessage(t, result.error));
        return;
      }
      showToast("success", t("toasts.written"));
      await onDone(true);
    });

  return (
    <div className="flex flex-col gap-3 rounded-md border bg-muted/40 p-4">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="context-write-title">{t("write.titleLabel")}</Label>
        <Input
          id="context-write-title"
          value={title}
          maxLength={DOCUMENT_TITLE_MAX_CHARS}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={t("write.titlePlaceholder")}
          className="bg-card"
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="context-write-text">{t("write.textLabel")}</Label>
        <Textarea
          id="context-write-text"
          value={text}
          maxLength={DOCUMENT_TEXT_MAX_CHARS}
          onChange={(e) => setText(e.target.value)}
          placeholder={t("write.textPlaceholder")}
          className="min-h-40 bg-card"
        />
        <div className="text-right text-xs text-muted-foreground tabular-nums">
          {t("write.count", { count: text.length, max: DOCUMENT_TEXT_MAX_CHARS })}
        </div>
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" className="h-8 px-3" onClick={() => onDone(false)}>
          {t("write.cancel")}
        </Button>
        <Button
          type="button"
          className="h-8 gap-1.5 px-3"
          disabled={!valid || saving}
          aria-busy={saving}
          onClick={save}
        >
          {saving && (
            <LoaderCircle
              aria-hidden
              className="size-4 motion-safe:animate-spin"
              strokeWidth={1.5}
            />
          )}
          {saving ? t("write.saving") : t("write.save")}
        </Button>
      </div>
    </div>
  );
}

function BriefSection({
  context,
  reload,
  date,
}: {
  context: ProjectContext;
  reload: () => Promise<void>;
  date: (iso: string) => string;
}) {
  const t = useTranslations("ProjectContext");
  const [editing, setEditing] = useState<{ base: number; text: string } | null>(null);
  const [showVersions, setShowVersions] = useState(false);
  const [saving, startSaving] = useTransition();
  const [retrying, startRetrying] = useTransition();
  const current = context.briefs[0] ?? null;
  const older = context.briefs.slice(1);
  const state = context.briefState;
  // A new version arrived during editing (usually from the AI).
  const overtaken = !!editing && (current?.number ?? 0) !== editing.base;
  // The edit saved while the AI was writing: the AI version comes later, on top.
  const [savedWhileBusy, setSavedWhileBusy] = useState<number | null>(null);
  const replacedByAi =
    savedWhileBusy !== null && !!current && current.number > savedWhileBusy && !current.author;

  const save = () =>
    startSaving(async () => {
      if (!editing) return;
      const result = await editBriefAction({
        projectId: context.project.id,
        baseNumber: editing.base,
        text: editing.text,
      }).catch(() => ({ ok: false as const, error: "generic" as const }));
      if (!result.ok) {
        showToast("error", t("errors.title"), errorMessage(t, result.error));
        if (result.error === "conflict") await reload();
        return;
      }
      setEditing(null);
      setSavedWhileBusy(state === "PENDING" || state === "GENERATING" ? result.number : null);
      showToast("success", t("toasts.briefSaved"));
      await reload();
    });

  const retry = () =>
    startRetrying(async () => {
      const result = await retryBriefAction({ projectId: context.project.id }).catch(() => ({
        ok: false as const,
        error: "generic" as const,
      }));
      if (!result.ok && result.error !== "conflict") {
        showToast("error", t("errors.title"), t("errors.generic"));
      }
      await reload();
    });

  const meta = (brief: ProjectContext["briefs"][number]) =>
    brief.author
      ? t("brief.byPerson", {
          number: brief.number,
          name: brief.author,
          date: date(brief.createdAt),
        })
      : t("brief.byAi", { number: brief.number, date: date(brief.createdAt) });

  return (
    <section aria-labelledby="context-brief" className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h3 id="context-brief" className="font-semibold">
          {t("brief.title")}
        </h3>
        {context.canWrite && current && !editing && (
          <Button
            type="button"
            variant="outline"
            className="h-8 px-3"
            onClick={() => setEditing({ base: current.number, text: current.text })}
          >
            {t("brief.edit")}
          </Button>
        )}
      </div>
      <p className="text-sm text-muted-foreground">{t("brief.help")}</p>

      {(state === "PENDING" || state === "GENERATING") && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-md bg-status-tint px-3 py-2 text-primary"
        >
          <LoaderCircle aria-hidden className="size-4 motion-safe:animate-spin" strokeWidth={1.5} />
          {t("brief.preparing")}
        </div>
      )}
      {state === "FAILED" && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-md border border-destructive/40 px-3 py-2"
        >
          <span className="text-destructive">{t("brief.failed")}</span>
          {context.canWrite && (
            <Button
              type="button"
              variant="outline"
              className="h-8 gap-1.5 px-3"
              disabled={retrying}
              aria-busy={retrying}
              onClick={retry}
            >
              {retrying && (
                <LoaderCircle
                  aria-hidden
                  className="size-4 motion-safe:animate-spin"
                  strokeWidth={1.5}
                />
              )}
              {t("brief.retry")}
            </Button>
          )}
        </div>
      )}

      {editing ? (
        <div className="flex flex-col gap-2">
          {overtaken && (
            <p role="status" className="rounded-md bg-status-tint px-3 py-2 text-sm text-primary">
              {t("brief.overtaken")}
            </p>
          )}
          <Label htmlFor="context-brief-text" className="sr-only">
            {t("brief.title")}
          </Label>
          <Textarea
            id="context-brief-text"
            value={editing.text}
            maxLength={BRIEF_TEXT_MAX_CHARS}
            onChange={(e) => setEditing({ ...editing, text: e.target.value })}
            className="min-h-64 font-mono text-[13px]"
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground tabular-nums">
              {t("write.count", { count: editing.text.length, max: BRIEF_TEXT_MAX_CHARS })}
            </span>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                className="h-8 px-3"
                onClick={() => setEditing(null)}
              >
                {t("write.cancel")}
              </Button>
              <Button
                type="button"
                className="h-8 gap-1.5 px-3"
                disabled={saving}
                aria-busy={saving}
                onClick={save}
              >
                {saving && (
                  <LoaderCircle
                    aria-hidden
                    className="size-4 motion-safe:animate-spin"
                    strokeWidth={1.5}
                  />
                )}
                {saving ? t("write.saving") : t("brief.save")}
              </Button>
            </div>
          </div>
        </div>
      ) : current ? (
        <div className="flex flex-col gap-2">
          {replacedByAi && (
            <p role="status" className="rounded-md bg-status-tint px-3 py-2 text-sm text-primary">
              {t("brief.replacedByAi")}
            </p>
          )}
          <div className="text-xs text-muted-foreground">{meta(current)}</div>
          {current.text ? (
            <div
              className="rounded-md border bg-muted/40 p-4 whitespace-pre-wrap"
              data-testid="context-brief"
            >
              {current.text}
            </div>
          ) : (
            <p className="text-muted-foreground">{t("brief.emptyNoDocs")}</p>
          )}
          {current.sources.length > 0 && (
            <p className="text-xs text-muted-foreground">
              {t("brief.sources", { names: current.sources.join(", ") })}
            </p>
          )}
          {current.leftOut.length > 0 && (
            <p className="text-xs text-warning">
              {t("brief.leftOut", { names: current.leftOut.join(", ") })}
            </p>
          )}
        </div>
      ) : (
        state === "IDLE" && <p className="text-muted-foreground">{t("brief.none")}</p>
      )}

      {older.length > 0 && (
        <div className="flex flex-col gap-2">
          <button
            type="button"
            className="self-start text-sm text-primary underline-offset-4 hover:underline"
            aria-expanded={showVersions}
            onClick={() => setShowVersions((v) => !v)}
          >
            {showVersions
              ? t("brief.hideVersions")
              : t("brief.showVersions", { count: older.length })}
          </button>
          {showVersions && (
            <ol className="flex flex-col gap-3">
              {older.map((b) => (
                <li key={b.number} className="flex flex-col gap-1 rounded-md border p-3">
                  <div className="text-xs text-muted-foreground">{meta(b)}</div>
                  <div className="line-clamp-6 whitespace-pre-wrap text-muted-foreground">
                    {b.text || t("brief.emptyNoDocs")}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </section>
  );
}
