"use client";

import { useTransition } from "react";
import { CalendarDays } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useRouter } from "@/i18n/navigation";
import { connectMyCalendarAction, disconnectMyCalendarAction } from "@/server/actions/calendars";
import { showToast } from "./toaster";

// "My calendar" (profile menu): each person connects their own calendar, with the providers the
// admin enabled. With the real Recall.ai, connecting opens the provider's sign-in (OAuth); with the
// simulated one it connects right away.

export type MyCalendar = {
  connected: { platform: "GOOGLE" | "MICROSOFT"; email: string | null } | null;
  /** Providers active in the company (and available in this environment). */
  providers: ("MICROSOFT" | "GOOGLE")[];
};

export function CalendarSheet({
  open,
  onOpenChange,
  calendar,
  returnFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  calendar: MyCalendar;
  returnFocus: () => void;
}) {
  const t = useTranslations("Shell.calendar");
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const connect = (platform: "GOOGLE" | "MICROSOFT") =>
    startTransition(async () => {
      const result = await connectMyCalendarAction(platform).catch(() => null);
      if (!result?.ok) {
        showToast("error", t("toasts.failed.title"), t("toasts.failed.description"));
        return;
      }
      if (result.redirect) {
        window.location.assign(result.redirect);
        return;
      }
      showToast("success", t("toasts.on"));
      onOpenChange(false);
      router.refresh();
    });

  const disconnect = () =>
    startTransition(async () => {
      const result = await disconnectMyCalendarAction().catch(() => null);
      if (!result?.ok) {
        showToast("error", t("toasts.failed.title"), t("toasts.failed.description"));
        return;
      }
      showToast("info", t("toasts.off"));
      onOpenChange(false);
      router.refresh();
    });

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        closeLabel={t("close")}
        className="sm:max-w-[420px]"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus();
        }}
      >
        <SheetHeader>
          <SheetTitle>{t("title")}</SheetTitle>
          <SheetDescription>{t("help")}</SheetDescription>
        </SheetHeader>
        <SheetBody>
          {calendar.connected ? (
            <div className="flex items-center gap-3 rounded-lg border p-4">
              <span
                aria-hidden
                className="inline-flex size-9 items-center justify-center rounded-md bg-secondary text-muted-foreground"
              >
                <CalendarDays className="size-4" strokeWidth={1.5} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium">
                  {t(`providers.${calendar.connected.platform}`)}
                </div>
                <div className="truncate text-xs text-success">
                  {t("connected", { email: calendar.connected.email ?? "" })}
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                className="h-9 px-3"
                disabled={pending}
                onClick={disconnect}
              >
                {pending ? t("disconnecting") : t("disconnect")}
              </Button>
            </div>
          ) : calendar.providers.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("none")}</p>
          ) : (
            <div className="flex flex-col gap-2">
              {calendar.providers.map((platform) => (
                <Button
                  key={platform}
                  type="button"
                  variant="outline"
                  className="h-11 justify-start gap-3 px-4"
                  disabled={pending}
                  onClick={() => connect(platform)}
                >
                  <CalendarDays
                    aria-hidden
                    className="size-4 text-muted-foreground"
                    strokeWidth={1.5}
                  />
                  {pending
                    ? t("connecting")
                    : t("connect", { provider: t(`providers.${platform}`) })}
                </Button>
              ))}
            </div>
          )}
          <p className="text-xs text-muted-foreground">{t("note")}</p>
        </SheetBody>
      </SheetContent>
    </Sheet>
  );
}
