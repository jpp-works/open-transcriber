"use client";

import { useState, useTransition } from "react";
import { Mail, UserPlus, X } from "lucide-react";
import { useTranslations } from "next-intl";
import * as z from "zod";
import { SubmitButton } from "@/components/auth/auth-card";
import { Avatar } from "@/components/shell/avatar";
import { showToast } from "@/components/shell/toaster";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useRouter } from "@/i18n/navigation";
import { shareMeetingAction } from "@/server/actions/share";

// Share meeting: colleagues by name or email, or external emails; what to include. Colleagues get
// the meeting in their account; external people get the summary by email.

type Draft =
  | { key: string; kind: "member"; id: string; name: string }
  | { key: string; kind: "email"; email: string };

const fold = (value: string) =>
  value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .trim()
    .toLowerCase();

export function ShareDialog({
  open,
  onOpenChange,
  meetingId,
  colleagues,
  selfId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  meetingId: string;
  colleagues: { id: string; name: string; email: string }[];
  selfId: string;
}) {
  const t = useTranslations("Meeting.shareDialog");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        closeLabel={t("close")}
        className="top-24 max-w-[520px] translate-y-0 gap-0 rounded-lg p-0 sm:max-w-[520px] max-lg:max-h-[calc(100dvh-7rem)] max-lg:overflow-y-auto max-md:top-4 max-md:max-h-[calc(100dvh-2rem)]"
      >
        {/* Each opening starts empty. */}
        {open && (
          <ShareForm
            meetingId={meetingId}
            colleagues={colleagues.filter((c) => c.id !== selfId)}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ShareForm({
  meetingId,
  colleagues,
  onDone,
}: {
  meetingId: string;
  colleagues: { id: string; name: string; email: string }[];
  onDone: () => void;
}) {
  const t = useTranslations("Meeting");
  const toasts = useTranslations("Toasts");
  const router = useRouter();
  const [who, setWho] = useState("");
  const [whoError, setWhoError] = useState(false);
  const [draft, setDraft] = useState<Draft[]>([]);
  const [include, setInclude] = useState({ summary: true, tasks: true, transcript: false });
  const [pending, startTransition] = useTransition();

  const add = () => {
    const value = who.trim();
    if (!value) return;
    const key = fold(value);
    // A colleague by name or email; otherwise, an external email.
    const colleague =
      colleagues.find((c) => fold(c.email) === key) ?? colleagues.find((c) => fold(c.name) === key);
    let item: Draft | null = null;
    if (colleague)
      item = { key: `m-${colleague.id}`, kind: "member", id: colleague.id, name: colleague.name };
    else if (z.email().safeParse(value).success)
      item = { key: `e-${key}`, kind: "email", email: key };
    if (!item) {
      setWhoError(true);
      showToast("error", t("shareToasts.who.title"), t("shareToasts.who.description"));
      return;
    }
    setWhoError(false);
    setDraft((all) => (all.some((d) => d.key === item.key) ? all : [...all, item]));
    setWho("");
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (draft.length === 0) {
      showToast("error", t("shareToasts.none.title"), t("shareToasts.none.description"));
      return;
    }
    if (!include.summary && !include.tasks && !include.transcript) {
      showToast("error", t("shareToasts.nothing.title"), t("shareToasts.nothing.description"));
      return;
    }
    startTransition(async () => {
      const result = await shareMeetingAction({
        meetingId,
        memberIds: draft.flatMap((d) => (d.kind === "member" ? [d.id] : [])),
        emails: draft.flatMap((d) => (d.kind === "email" ? [d.email] : [])),
        include,
      }).catch(() => null);
      if (!result?.ok) {
        if (result?.error === "emailFailed") {
          showToast(
            "error",
            t("shareToasts.emailFailed.title"),
            t("shareToasts.emailFailed.description"),
          );
          router.refresh();
        } else {
          showToast("error", toasts("saveFailed.title"), toasts("saveFailed.description"));
        }
        return;
      }
      showToast(
        "success",
        t("shareToasts.shared.title"),
        t("shareToasts.shared.description", {
          people: result.members + result.emails,
          emails: result.emails,
        }),
      );
      onDone();
      router.refresh();
    });
  };

  const parts = [
    ["summary", t("shareDialog.includeSummary")],
    ["tasks", t("shareDialog.includeTasks")],
    ["transcript", t("shareDialog.includeTranscript")],
  ] as const;

  return (
    <form onSubmit={submit} noValidate className="flex flex-col">
      <div className="px-6 pt-5 pb-3 max-md:px-4">
        <DialogTitle className="text-lg font-semibold">{t("shareDialog.title")}</DialogTitle>
      </div>
      <div className="flex flex-col gap-4 px-6 pb-4 max-md:px-4">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="share-who">{t("shareDialog.addPeople")}</Label>
          <div className="flex gap-2 max-[23rem]:flex-col">
            <Input
              id="share-who"
              value={who}
              list="share-colleagues"
              autoComplete="off"
              aria-invalid={whoError}
              placeholder={t("shareDialog.placeholder")}
              onChange={(event) => {
                setWho(event.target.value);
                setWhoError(false);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  add();
                }
              }}
              className="h-10 flex-1 max-[23rem]:flex-none"
            />
            <datalist id="share-colleagues">
              {colleagues.map((c) => (
                <option key={c.id} value={c.name} />
              ))}
            </datalist>
            <Button type="button" variant="outline" className="h-10 gap-2 px-3.5" onClick={add}>
              <UserPlus aria-hidden className="size-4" strokeWidth={1.5} />
              {t("shareDialog.add")}
            </Button>
          </div>
          <span className="text-xs text-muted-foreground">{t("shareDialog.hint")}</span>
        </div>

        <ul className="flex flex-col overflow-hidden rounded-md border" aria-live="polite">
          {draft.length === 0 && (
            <li className="p-3 text-[13px] text-muted-foreground">{t("shareDialog.empty")}</li>
          )}
          {draft.map((d, i) => {
            const label = d.kind === "member" ? d.name : d.email;
            return (
              <li
                key={d.key}
                className={
                  i > 0
                    ? "flex items-center gap-2.5 border-t px-3 py-2.5"
                    : "flex items-center gap-2.5 px-3 py-2.5"
                }
              >
                {d.kind === "member" ? (
                  <Avatar name={d.name} className="size-7 bg-secondary text-[11px] text-primary" />
                ) : (
                  <span
                    aria-hidden
                    className="inline-flex size-7 items-center justify-center rounded-full bg-secondary text-muted-foreground"
                  >
                    <Mail className="size-3.5" strokeWidth={1.5} />
                  </span>
                )}
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm">{label}</span>
                  <span className="text-xs text-muted-foreground">
                    {d.kind === "member" ? t("shareDialog.onPlatform") : t("shareDialog.byEmail")}
                  </span>
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="text-muted-foreground"
                  aria-label={t("shareDialog.remove", { name: label })}
                  onClick={() => setDraft((all) => all.filter((x) => x.key !== d.key))}
                >
                  <X aria-hidden className="size-3.5" strokeWidth={2} />
                </Button>
              </li>
            );
          })}
        </ul>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">{t("shareDialog.include")}</legend>
          {parts.map(([key, label]) => (
            <div key={key} className="flex items-center gap-2.5">
              <Checkbox
                id={`share-${key}`}
                checked={include[key]}
                onCheckedChange={(value) =>
                  setInclude((all) => ({ ...all, [key]: value === true }))
                }
              />
              <Label htmlFor={`share-${key}`} className="font-normal">
                {label}
              </Label>
            </div>
          ))}
        </fieldset>
      </div>
      <DialogFooter className="m-0 rounded-b-lg border-t bg-transparent px-6 py-4 max-md:px-4">
        <DialogClose asChild>
          <Button type="button" variant="outline" className="h-10 px-3.5">
            {t("shareDialog.cancel")}
          </Button>
        </DialogClose>
        <SubmitButton
          pending={pending}
          pendingLabel={t("shareDialog.submitting")}
          className="h-10 w-auto px-4"
        >
          {t("shareDialog.submit")}
        </SubmitButton>
      </DialogFooter>
    </form>
  );
}
