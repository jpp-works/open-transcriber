"use client";

import { useState, useTransition } from "react";
import { CalendarDays } from "lucide-react";
import { useTranslations } from "next-intl";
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
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useRouter } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { connectBotAccountAction, setProviderEnabledAction } from "@/server/actions/calendars";
import { SettingsCard } from "./assistant-tab";

// Admin › Assistant and integrations, on the right: the company's calendar providers and the
// assistant account for invitations. Without a configured OAuth client (real Recall.ai) the connect
// buttons do not appear; with the simulated one they connect right away.

type Platform = "MICROSOFT" | "GOOGLE";

export type ProviderRow = {
  platform: Platform;
  /** Can be connected in this environment. */
  available: boolean;
  /** Active in the company. */
  enabled: boolean;
  /** People with a connected calendar. */
  people: number;
};

export type BotAccount = { platform: Platform; email: string | null } | null;

export function IntegrationsCards({
  providers,
  botAccount,
}: {
  providers: ProviderRow[];
  botAccount: BotAccount;
}) {
  return (
    <>
      <CalendarsCard providers={providers} />
      <InviteCard botAccount={botAccount} providers={providers} />
    </>
  );
}

function CalendarsCard({ providers }: { providers: ProviderRow[] }) {
  const t = useTranslations("Management.assistant.calendars");
  const toasts = useTranslations("Toasts");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [confirm, setConfirm] = useState<Platform | null>(null);

  const set = (platform: Platform, enabled: boolean) =>
    startTransition(async () => {
      const result = await setProviderEnabledAction(platform, enabled).catch(() => null);
      setConfirm(null);
      if (!result?.ok) {
        showToast("error", toasts("saveFailed.title"), toasts("saveFailed.description"));
        return;
      }
      showToast(enabled ? "success" : "info", enabled ? t("on") : t("off"));
      router.refresh();
    });

  const name = (platform: Platform) => (platform === "MICROSOFT" ? t("microsoft") : t("google"));

  return (
    <section
      aria-label={t("title")}
      className="overflow-hidden rounded-lg border bg-card shadow-card"
    >
      <header className="border-b px-5 py-4">
        <h2 className="text-base font-semibold">{t("title")}</h2>
      </header>
      <ul>
        {providers.map((p, i) => (
          <li
            key={p.platform}
            className={cn("flex items-center gap-3 px-5 py-4", i > 0 && "border-t")}
          >
            <span
              aria-hidden
              className="inline-flex size-8 items-center justify-center rounded-md bg-secondary text-muted-foreground"
            >
              <CalendarDays className="size-4" strokeWidth={1.5} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium">{name(p.platform)}</div>
              <div
                className={cn("text-[13px]", p.enabled ? "text-success" : "text-muted-foreground")}
              >
                {p.enabled ? t("connected", { count: p.people }) : t("notConnected")}
              </div>
            </div>
            {p.enabled ? (
              <Button
                type="button"
                variant="outline"
                className="h-9 px-3"
                disabled={pending}
                onClick={() => setConfirm(p.platform)}
              >
                {t("disconnect")}
              </Button>
            ) : (
              p.available && (
                <Button
                  type="button"
                  variant="outline"
                  className="h-9 px-3"
                  disabled={pending}
                  onClick={() => set(p.platform, true)}
                >
                  {t("connect")}
                </Button>
              )
            )}
          </li>
        ))}
      </ul>
      <p className="border-t px-5 py-4 text-[13px] text-muted-foreground">{t("help")}</p>

      <AlertDialog open={confirm !== null} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("confirm.title", { provider: confirm ? name(confirm) : "" })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("confirm.description", { provider: confirm ? name(confirm) : "" })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>{t("confirm.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={pending}
              onClick={(event) => {
                event.preventDefault();
                if (confirm) set(confirm, false);
              }}
            >
              {t("confirm.confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

function InviteCard({
  botAccount,
  providers,
}: {
  botAccount: BotAccount;
  providers: ProviderRow[];
}) {
  const t = useTranslations("Management.assistant.invite");
  const toasts = useTranslations("Toasts");
  const router = useRouter();
  const [choosing, setChoosing] = useState(false);
  const [pending, startTransition] = useTransition();
  const available = providers.filter((p) => p.available);

  const connect = (platform: Platform) =>
    startTransition(async () => {
      const result = await connectBotAccountAction(platform).catch(() => null);
      if (!result?.ok) {
        showToast("error", toasts("saveFailed.title"), toasts("saveFailed.description"));
        return;
      }
      if (result.redirect) {
        window.location.assign(result.redirect);
        return;
      }
      setChoosing(false);
      showToast("success", t("connectedToast"));
      router.refresh();
    });

  const copy = async () => {
    if (!botAccount?.email) return;
    try {
      await navigator.clipboard.writeText(botAccount.email);
      showToast("success", t("copied"));
    } catch {
      showToast("error", toasts("saveFailed.title"), toasts("saveFailed.description"));
    }
  };

  return (
    <SettingsCard title={t("title")}>
      <div className="flex flex-col gap-3 px-5 py-4">
        <p className="text-[13px] text-muted-foreground">{t("help")}</p>
        <div className="flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-2 text-[13px]">
            <span
              aria-hidden
              className={cn(
                "size-2 rounded-full",
                botAccount ? "bg-success" : "bg-muted-foreground/50",
              )}
            />
            {t("account")} · {botAccount ? t("linked") : t("notConnected")}
          </span>
          {available.length > 0 && (
            <button
              type="button"
              onClick={() => setChoosing(true)}
              className="rounded-sm text-[13px] font-medium text-primary outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/30"
            >
              {botAccount ? t("change") : t("connect")}
            </button>
          )}
        </div>
        {botAccount?.email && (
          <div className="flex gap-2">
            <Input
              readOnly
              aria-label={t("address")}
              value={botAccount.email}
              className="h-10 flex-1 font-mono text-[13px]"
            />
            <Button type="button" variant="outline" className="h-10 px-3.5" onClick={copy}>
              {t("copy")}
            </Button>
          </div>
        )}
      </div>

      <Dialog open={choosing} onOpenChange={setChoosing}>
        <DialogContent
          closeLabel={t("close")}
          className="max-w-[440px] gap-4 rounded-lg p-6 sm:max-w-[440px]"
        >
          <DialogTitle className="text-lg font-semibold">{t("chooseTitle")}</DialogTitle>
          <DialogDescription>{t("chooseHelp")}</DialogDescription>
          <div className="flex flex-col gap-2">
            {available.map((p) => (
              <Button
                key={p.platform}
                type="button"
                variant="outline"
                className="h-11 justify-between px-4"
                disabled={pending}
                onClick={() => connect(p.platform)}
              >
                <span className="inline-flex items-center gap-3">
                  <CalendarDays
                    aria-hidden
                    className="size-4 text-muted-foreground"
                    strokeWidth={1.5}
                  />
                  {p.platform === "MICROSOFT" ? "Microsoft 365" : "Google Workspace"}
                </span>
                {botAccount?.platform === p.platform && (
                  <span className="rounded-full bg-status-tint px-2 text-[11px] font-semibold text-primary">
                    {t("current")}
                  </span>
                )}
              </Button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">{t("chooseNote")}</p>
        </DialogContent>
      </Dialog>
    </SettingsCard>
  );
}
