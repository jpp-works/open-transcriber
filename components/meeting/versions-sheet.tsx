"use client";

import { useState, useTransition } from "react";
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
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useRouter } from "@/i18n/navigation";
import type { AppLocale } from "@/i18n/routing";
import { describeChanges } from "@/lib/format/changes";
import { formatStamp } from "@/lib/format/dates";
import { cn } from "@/lib/utils";
import { restoreVersionAction } from "@/server/actions/summary";
import type { VersionView } from "@/server/data/meeting-detail";

// Summary versions: newest to oldest, with author, when and what changed. "View" shows an old
// version read-only; "Restore" asks for confirmation and creates a new version (none is ever
// deleted).

export function VersionsSheet({
  open,
  onOpenChange,
  meetingId,
  versions,
  viewing,
  canEdit,
  timeZone,
  onView,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  meetingId: string;
  versions: VersionView[];
  /** Number of the version being viewed (null: the current one). */
  viewing: number | null;
  canEdit: boolean;
  timeZone: string;
  onView: (number: number | null) => void;
}) {
  const t = useTranslations("Meeting.versions");
  const changes = useTranslations("SummaryChanges");
  const locale = useLocale() as AppLocale;
  const current = versions.at(-1)?.number ?? 0;
  const [confirm, setConfirm] = useState<number | null>(null);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent closeLabel={t("close")} className="sm:max-w-[420px]">
        <SheetHeader>
          <SheetTitle>{t("title")}</SheetTitle>
          <SheetDescription>{t("subtitle")}</SheetDescription>
        </SheetHeader>
        <ol className="flex-1 overflow-y-auto px-6 pt-2 pb-6 max-md:px-4">
          {[...versions].reverse().map((v, i) => {
            const isCurrent = v.number === current;
            const isViewing = (viewing ?? current) === v.number;
            return (
              <li
                key={v.number}
                data-testid="summary-version"
                className={cn(
                  "grid grid-cols-[20px_minmax(0,1fr)] gap-3 py-4",
                  i > 0 && "border-t",
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    "mt-0.5 inline-flex size-5 items-center justify-center rounded-full text-[11px] font-semibold",
                    isCurrent
                      ? "bg-primary text-primary-foreground"
                      : "bg-secondary text-foreground",
                  )}
                >
                  {v.number}
                </span>
                <div className="flex min-w-0 flex-col gap-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold">{t("number", { n: v.number })}</span>
                    {isCurrent && (
                      <span className="rounded-full bg-status-tint px-2 text-[11px] font-semibold text-primary">
                        {t("current")}
                      </span>
                    )}
                    {isViewing && !isCurrent && (
                      <span className="rounded-full bg-secondary px-2 text-[11px] font-semibold">
                        {t("viewing")}
                      </span>
                    )}
                  </div>
                  <span className="text-[13px]">
                    {v.author ? t("byUser", { name: v.author }) : t("byAI")}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {formatStamp(new Date(v.createdAt), locale, new Date(), timeZone)} ·{" "}
                    {describeChanges(v.changes, (key, values) => changes(key as "text", values))}
                  </span>
                  <span className="mt-1.5 flex gap-4">
                    <button
                      type="button"
                      onClick={() => {
                        onView(isCurrent ? null : v.number);
                        onOpenChange(false);
                      }}
                      className="rounded-sm text-[13px] font-medium text-primary outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/30"
                    >
                      {isCurrent ? t("viewCurrent") : t("view")}
                    </button>
                    {canEdit && !isCurrent && (
                      <button
                        type="button"
                        onClick={() => setConfirm(v.number)}
                        className="rounded-sm text-[13px] font-medium text-primary outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/30"
                      >
                        {t("restore")}
                      </button>
                    )}
                  </span>
                </div>
              </li>
            );
          })}
        </ol>
        <p className="border-t px-6 py-4 text-xs text-muted-foreground max-md:px-4 max-md:pb-[calc(16px+env(safe-area-inset-bottom))]">
          {t("footer")}
        </p>
      </SheetContent>
      <RestoreConfirm
        meetingId={meetingId}
        number={confirm}
        current={current}
        onClose={() => setConfirm(null)}
        onRestored={() => {
          onView(null);
          onOpenChange(false);
        }}
      />
    </Sheet>
  );
}

/** "Restore version N?" (confirmation, because it notifies everyone). */
export function RestoreConfirm({
  meetingId,
  number,
  current,
  onClose,
  onRestored,
}: {
  meetingId: string;
  /** Version to restore (null: closed). */
  number: number | null;
  current: number;
  onClose: () => void;
  onRestored: () => void;
}) {
  const t = useTranslations("Meeting");
  const toasts = useTranslations("Toasts");
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const restore = () =>
    startTransition(async () => {
      const result = await restoreVersionAction({
        meetingId,
        baseNumber: current,
        number: number!,
      }).catch(() => null);
      onClose();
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
        return;
      }
      showToast(
        "success",
        t("summaryToasts.restored.title"),
        t("summaryToasts.restored.description", { n: result.number! }),
      );
      onRestored();
      router.refresh();
    });

  return (
    <AlertDialog open={number !== null} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("versions.confirm.title", { n: number ?? 0 })}</AlertDialogTitle>
          <AlertDialogDescription>
            {t("versions.confirm.description", { next: current + 1 })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>{t("versions.confirm.cancel")}</AlertDialogCancel>
          <AlertDialogAction
            disabled={pending}
            onClick={(event) => {
              event.preventDefault();
              restore();
            }}
          >
            {t("versions.confirm.confirm")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
