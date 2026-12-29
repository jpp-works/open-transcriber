"use client";

import { Download, FileText, LoaderCircle, Trash2, Upload } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, useState, useTransition } from "react";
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
import { DOCUMENT_MAX_BYTES } from "@/lib/schemas/project-context";
import { removeTemplateAction } from "@/server/actions/project-context";
import type { ProjectContext } from "@/server/projects/documents";

// "Minutes template" section of the "Project context" panel: upload the team's Word minutes; when a
// meeting of the project is exported, the app fills them in. Managed by the admin and the project's
// PM; in the demo it can only be downloaded.

const EXAMPLE_FIELD = "{{resumo}}";
/** A file to download (not a page). */
const EXAMPLE_URL = "/api/minutes-template/example";
const field = (name: string) => `{{${name}}}`;

export function TemplateSection({
  context,
  reload,
  date,
}: {
  context: ProjectContext;
  reload: () => Promise<void>;
  date: (iso: string) => string;
}) {
  const t = useTranslations("ProjectContext.template");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [working, startWorking] = useTransition();
  const fileInput = useRef<HTMLInputElement>(null);
  const projectId = context.project.id;
  const template = context.template;

  const fail = (error: string, detail?: string | null) => {
    const key = `errors.${error}` as "errors.generic";
    const message = t.has(key)
      ? t(key, { field: detail || "none", example: EXAMPLE_FIELD, open: "{{", close: "}}" })
      : t("errors.generic");
    showToast("error", t("errors.title"), message);
  };

  const upload = (file: File) => {
    if (file.size > DOCUMENT_MAX_BYTES) return fail("tooBig");
    startWorking(async () => {
      const form = new FormData();
      form.set("file", file);
      const result = await fetch(`/api/projects/${encodeURIComponent(projectId)}/template`, {
        method: "POST",
        body: form,
      })
        .then((r) => r.json() as Promise<{ ok: boolean; error?: string; detail?: string | null }>)
        .catch(() => ({ ok: false, error: "generic", detail: null }));
      if (!result.ok) return fail(result.error ?? "generic", result.detail);
      showToast("success", template ? t("toasts.replaced") : t("toasts.uploaded"));
      await reload();
    });
  };

  const remove = () => {
    setConfirmRemove(false);
    startWorking(async () => {
      const result = await removeTemplateAction({ projectId }).catch(() => ({
        ok: false as const,
        error: "generic" as const,
      }));
      if (!result.ok) return fail(result.error);
      showToast("success", t("toasts.removed"));
      await reload();
    });
  };

  const spinner = (
    <LoaderCircle aria-hidden className="size-4 motion-safe:animate-spin" strokeWidth={1.5} />
  );

  return (
    <section aria-labelledby="context-template" className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3 max-md:flex-wrap max-md:gap-y-2">
        <h3 id="context-template" className="font-semibold">
          {t("title")}
        </h3>
        <div className="flex gap-2 max-md:flex-wrap">
          {!template && (
            <a
              href={EXAMPLE_URL}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium hover:bg-accent"
            >
              <Download aria-hidden className="size-3.5" strokeWidth={1.5} />
              {t("example")}
            </a>
          )}
          {context.canWrite && (
            <Button
              type="button"
              variant={template ? "outline" : "default"}
              className="h-8 gap-1.5 px-3"
              disabled={working}
              aria-busy={working}
              onClick={() => fileInput.current?.click()}
            >
              {working ? spinner : <Upload aria-hidden className="size-3.5" strokeWidth={1.5} />}
              {working ? t("working") : template ? t("replace") : t("upload")}
            </Button>
          )}
          <input
            ref={fileInput}
            type="file"
            accept=".docx,.dotx,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.wordprocessingml.template"
            className="hidden"
            aria-label={template ? t("replace") : t("upload")}
            data-testid="template-file"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) upload(file);
            }}
          />
        </div>
      </div>
      <p className="text-sm text-muted-foreground">{t("help", { example: EXAMPLE_FIELD })}</p>

      {template ? (
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-3 rounded-md border px-3 py-2.5">
            <FileText
              aria-hidden
              className="size-4 shrink-0 text-muted-foreground"
              strokeWidth={1.5}
            />
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium" title={template.name}>
                {template.name}
              </div>
              <div className="text-xs text-muted-foreground">
                {t("by", { name: template.createdBy, date: date(template.createdAt) })}
              </div>
            </div>
            <a
              href={`/api/projects/${encodeURIComponent(projectId)}/template`}
              className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
              aria-label={t("download", { name: template.name })}
              title={t("download", { name: template.name })}
            >
              <Download aria-hidden className="size-4" strokeWidth={1.5} />
            </a>
            {context.canWrite && (
              <Button
                type="button"
                variant="ghost"
                className="h-8 gap-1.5 px-2"
                disabled={working}
                onClick={() => setConfirmRemove(true)}
              >
                {working ? spinner : <Trash2 aria-hidden className="size-3.5" strokeWidth={1.5} />}
                {t("remove")}
              </Button>
            )}
          </div>
          {template.missing.length > 0 && (
            <p className="text-sm text-warning">
              {t("missing", { fields: template.missing.map(field).join(", ") })}
            </p>
          )}
        </div>
      ) : (
        <p className="rounded-md border border-dashed px-4 py-6 text-center text-muted-foreground">
          {t("empty")}
        </p>
      )}

      <AlertDialog open={confirmRemove} onOpenChange={setConfirmRemove}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("confirm.title")}</AlertDialogTitle>
            <AlertDialogDescription>{t("confirm.body")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("confirm.cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={remove}>{t("confirm.remove")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
