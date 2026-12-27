"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { MoreHorizontal } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { FormError, SubmitButton } from "@/components/auth/auth-card";
import { showToast } from "@/components/shell/toaster";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useRouter } from "@/i18n/navigation";
import type { AppLocale } from "@/i18n/routing";
import { addDays } from "@/lib/dates";
import { formatLongDate } from "@/lib/format/dates";
import {
  closeCompanyAction,
  reactivateCompanyAction,
  requestCompanyCodeAction,
  resendAdminInviteAction,
  suspendCompanyAction,
  type CompanyResult,
} from "@/server/actions/companies";
import type { CompanyRow } from "@/server/data/companies";

// "⋯" menu for each company, with the actions of its current state: resend invitation (being set
// up), suspend, reactivate and close (typing the name as confirmation). Suspend, reactivate and
// close open a confirmation and only happen with the code sent to the developer's email.

const DELETION_DAYS = 30;

type Confirmable = "suspend" | "reactivate" | "close";

export function CompanyActions({ company, now }: { company: CompanyRow; now: Date }) {
  const t = useTranslations("Developer.actions");
  const locale = useLocale() as AppLocale;
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState<Confirmable | null>(null);

  const deleteOn = formatLongDate(addDays(now.toISOString().slice(0, 10), DELETION_DAYS), locale);
  const id = { companyId: company.id };
  const name = company.name;
  const { status } = company;

  const resend = () =>
    startTransition(async () => {
      const result = await resendAdminInviteAction(id).catch(() => null);
      if (!result?.ok) {
        const code = result && !result.ok ? result.error : "generic";
        showToast("error", t("errorTitle"), t(`errors.${code}` as "errors.generic"));
        return;
      }
      showToast(
        "success",
        t("resent.title"),
        t("resent.description", { name: company.admin?.name ?? "" }),
      );
      router.refresh();
    });

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label={t("menu", { name })}
            disabled={pending}
            className="size-8"
          >
            <MoreHorizontal aria-hidden className="size-4" strokeWidth={1.5} />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {status === "SETUP" && (
            <DropdownMenuItem onSelect={resend}>{t("resend")}</DropdownMenuItem>
          )}
          {(status === "ACTIVE" || status === "SETUP") && (
            <DropdownMenuItem onSelect={() => setConfirming("suspend")}>
              {t("suspend")}
            </DropdownMenuItem>
          )}
          {(status === "SUSPENDED" || status === "CLOSING") && (
            <DropdownMenuItem onSelect={() => setConfirming("reactivate")}>
              {t("reactivate")}
            </DropdownMenuItem>
          )}
          {status !== "CLOSING" && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => setConfirming("close")}>
                {t("close")}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      {confirming && (
        <ConfirmWithCode
          key={confirming}
          action={confirming}
          company={company}
          deleteOn={deleteOn}
          onClose={() => setConfirming(null)}
          onDone={() => router.refresh()}
        />
      )}
    </>
  );
}

/**
 * Confirmation with an emailed code: "Send code" and then the code and the action button. Closing
 * also asks for the company name, before the code.
 */
function ConfirmWithCode({
  action,
  company,
  deleteOn,
  onClose,
  onDone,
}: {
  action: Confirmable;
  company: CompanyRow;
  deleteOn: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useTranslations("Developer.actions");
  const [pending, startTransition] = useTransition();
  const [typedName, setTypedName] = useState("");
  const [sent, setSent] = useState(false);
  /** How many codes were sent: each send (and resend) moves focus to the field. */
  const [sends, setSends] = useState(0);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const firstField = useRef<HTMLInputElement>(null);
  const codeField = useRef<HTMLInputElement>(null);
  const name = company.name;
  const id = { companyId: company.id };
  const nameOk = action !== "close" || typedName.trim() === name;
  const codeOk = /^\d{6}$/.test(code.trim());

  const texts = {
    suspend: {
      title: t("confirmSuspend.title", { name }),
      description: t("confirmSuspend.description"),
      submit: t("confirmSuspend.submit"),
    },
    reactivate: {
      title: t("confirmReactivate.title", { name }),
      description: t("confirmReactivate.description"),
      submit: t("confirmReactivate.submit"),
    },
    close: {
      title: t("confirm.title", { name }),
      description: t("confirm.description", { date: deleteOn }),
      submit: t("confirm.submit"),
    },
  }[action];

  const failed = (result: CompanyResult | null) => {
    const key = result && !result.ok ? result.error : "generic";
    setError(t(`errors.${key}` as "errors.generic"));
  };

  const sendCode = () =>
    startTransition(async () => {
      setError(null);
      const result = await requestCompanyCodeAction({ ...id, action }).catch(() => null);
      if (!result?.ok) return failed(result);
      setSent(true);
      setSends((n) => n + 1);
      setCode("");
      showToast("info", t("code.sentTitle"), t("code.sentDescription"));
    });

  // After the field exists: inside a transition the render may arrive after the next frame (it did
  // in CI), and focus was lost together with the "Send code" button.
  useEffect(() => {
    if (sends > 0) codeField.current?.focus();
  }, [sends]);

  const confirm = () =>
    startTransition(async () => {
      setError(null);
      const run = {
        suspend: () => suspendCompanyAction({ ...id, code }),
        reactivate: () => reactivateCompanyAction({ ...id, code }),
        close: () => closeCompanyAction({ ...id, code, confirmName: typedName }),
      }[action];
      const result = await run().catch(() => null);
      if (!result?.ok) return failed(result);
      onClose();
      if (action === "suspend") {
        showToast("info", t("suspended.title", { name }), t("suspended.description"));
      } else if (action === "reactivate") {
        showToast("success", t("reactivated.title", { name }), t("reactivated.description"));
      } else {
        showToast(
          "error",
          t("closed.title", { name }),
          t("closed.description", { date: deleteOn }),
        );
      }
      onDone();
    });

  return (
    <AlertDialog open onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent
        // Focus goes to the first field (Radix would put it on "Cancel").
        onOpenAutoFocus={(e) => {
          if (!firstField.current) return;
          e.preventDefault();
          firstField.current.focus();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{texts.title}</AlertDialogTitle>
          <AlertDialogDescription>{texts.description}</AlertDialogDescription>
        </AlertDialogHeader>
        <form
          id={`confirm-${company.id}`}
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!nameOk || pending) return;
            if (sent && codeOk) confirm();
            else if (!sent) sendCode();
          }}
        >
          {action === "close" && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`close-name-${company.id}`}>{t("confirm.label")}</Label>
              <Input
                ref={firstField}
                id={`close-name-${company.id}`}
                autoComplete="off"
                value={typedName}
                onChange={(e) => setTypedName(e.target.value)}
              />
            </div>
          )}
          {sent && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`code-${company.id}`}>{t("code.label")}</Label>
              <Input
                ref={codeField}
                id={`code-${company.id}`}
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                className="w-40 font-mono tracking-widest tabular-nums"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
              />
              <span className="text-xs text-muted-foreground">
                {t("code.help")}{" "}
                <button
                  type="button"
                  className="rounded-sm text-foreground underline outline-none focus-visible:ring-3 focus-visible:ring-ring/30"
                  onClick={sendCode}
                  disabled={pending}
                >
                  {t("code.resend")}
                </button>
              </span>
            </div>
          )}
          {error && <FormError>{error}</FormError>}
        </form>
        <AlertDialogFooter>
          <AlertDialogCancel variant="ghost" className="h-10 px-3.5">
            {t("confirm.cancel")}
          </AlertDialogCancel>
          {sent ? (
            <SubmitButton
              form={`confirm-${company.id}`}
              pending={pending}
              pendingLabel={texts.submit}
              disabled={!nameOk || !codeOk}
              className={
                action === "close"
                  ? "h-10 w-auto bg-destructive px-4.5 text-card hover:bg-destructive/90"
                  : "h-10 w-auto px-4.5"
              }
            >
              {texts.submit}
            </SubmitButton>
          ) : (
            <SubmitButton
              form={`confirm-${company.id}`}
              pending={pending}
              pendingLabel={t("code.sending")}
              disabled={!nameOk}
              className="h-10 w-auto px-4.5"
            >
              {t("code.send")}
            </SubmitButton>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
