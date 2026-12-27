"use client";

import { useOptimistic, useRef, useState, useTransition } from "react";
import { CalendarDays, GraduationCap, Loader, Lock, LogOut } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { LocaleSwitcher } from "@/components/common/locale-switcher";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { signOutAction } from "@/server/actions/auth";
import { setLocaleAction, setNotificationEmailsAction } from "@/server/actions/profile";
import { Avatar } from "./avatar";
import { ChangePasswordSheet } from "./change-password-sheet";
import { CalendarSheet, type MyCalendar } from "./calendar-sheet";
import { InstructionsSheet } from "./instructions-sheet";
import { setFlash, showToast } from "./toaster";
import { startTutorial } from "./tutorial";

// Profile menu: name and email, language, notification emails, my summary instructions, my
// calendar, change password, View tutorial and Sign out. A Popover rather than a menu: it has
// button groups and a switch, which must be reachable with Tab. Closes with Esc or a click outside;
// focus returns to the avatar.
export function AvatarMenu({
  name,
  email,
  notificationEmails,
  summaryInstructions,
  calendar = null,
  tutorial = false,
}: {
  name: string;
  email: string;
  /** "My calendar" (null for the developer, or with no provider active or connected). */
  calendar?: MyCalendar | null;
  /** null for the developer (gets no company notifications). */
  notificationEmails: boolean | null;
  /** null for the developer (has no summaries). */
  summaryInstructions: string | null;
  /** "View tutorial" (the developer has no guided tour). */
  tutorial?: boolean;
}) {
  const t = useTranslations("Shell");
  const toasts = useTranslations("Toasts");
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [instructionsOpen, setInstructionsOpen] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [instructions, setInstructions] = useState(summaryInstructions ?? "");
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [emails, setEmails] = useState(notificationEmails);
  // Optimistic update: the switch changes right away; if the server fails, it goes back.
  const [optimisticEmails, setOptimisticEmails] = useOptimistic(emails);
  const [, startTransition] = useTransition();
  const [signingOut, startSignOut] = useTransition();

  const toggleEmails = (on: boolean) =>
    startTransition(async () => {
      setOptimisticEmails(on);
      const result = await setNotificationEmailsAction(on).catch(() => ({ ok: false }));
      if (!result.ok) {
        showToast("error", toasts("saveFailed.title"), toasts("saveFailed.description"));
        return;
      }
      setEmails(on);
      if (on) showToast("success", toasts("emailsOn"));
      else showToast("info", toasts("emailsOff.title"), toasts("emailsOff.description"));
    });

  // The notice appears in the new language already, on the next page.
  const saveLocale = async (next: "pt" | "en") => {
    await setLocaleAction(next);
    setFlash({ kind: "localeChanged" });
  };

  // One panel at a time: the menu closes and the side panel opens.
  const openChangePassword = () => {
    setOpen(false);
    setPasswordOpen(true);
  };
  const openInstructions = () => {
    setOpen(false);
    setInstructionsOpen(true);
  };
  const openCalendar = () => {
    setOpen(false);
    setCalendarOpen(true);
  };

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          ref={triggerRef}
          data-tour="profile"
          aria-label={t("profileMenu")}
          className="inline-flex size-10 items-center justify-center rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/30 data-[state=open]:[&>span]:ring-2 data-[state=open]:[&>span]:ring-ring data-[state=open]:[&>span]:ring-offset-2 data-[state=open]:[&>span]:ring-offset-card"
        >
          <Avatar name={name} />
        </PopoverTrigger>
        <PopoverContent
          className="w-[280px]"
          aria-label={t("profileMenu")}
          // Right below the top bar (64 px).
          sideOffset={12}
        >
          <div className="border-b px-2 pt-2 pb-3">
            <div className="font-semibold">{name}</div>
            <div className="text-xs text-muted-foreground">{email}</div>
          </div>

          <div className="flex items-center justify-between gap-2 p-2">
            <span>{t("menu.language")}</span>
            <LocaleSwitcher size="sm" save={saveLocale} />
          </div>

          {optimisticEmails !== null && (
            <div className="flex items-center justify-between gap-2 p-2">
              <span id="email-toggle-label">{t("menu.emails")}</span>
              <Switch
                aria-labelledby="email-toggle-label"
                checked={optimisticEmails}
                onCheckedChange={toggleEmails}
              />
            </div>
          )}

          <div className="my-1 h-px bg-border" />
          {summaryInstructions !== null && (
            <button
              type="button"
              onClick={openInstructions}
              className="flex h-10 items-center gap-2.5 rounded-md px-2 text-left transition-colors duration-(--duration-fast) hover:bg-accent"
            >
              <Loader aria-hidden className="size-4 text-muted-foreground" strokeWidth={1.5} />
              {t("menu.instructions")}
            </button>
          )}
          {calendar && (
            <button
              type="button"
              onClick={openCalendar}
              className="flex h-10 items-center gap-2.5 rounded-md px-2 text-left transition-colors duration-(--duration-fast) hover:bg-accent"
            >
              <CalendarDays
                aria-hidden
                className="size-4 text-muted-foreground"
                strokeWidth={1.5}
              />
              {t("calendar.item")}
            </button>
          )}
          <button
            type="button"
            onClick={openChangePassword}
            className="flex h-10 items-center gap-2.5 rounded-md px-2 text-left transition-colors duration-(--duration-fast) hover:bg-accent"
          >
            <Lock aria-hidden className="size-4 text-muted-foreground" strokeWidth={1.5} />
            {t("menu.changePassword")}
          </button>
          {tutorial && (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                startTutorial();
              }}
              className="flex h-10 items-center gap-2.5 rounded-md px-2 text-left transition-colors duration-(--duration-fast) hover:bg-accent"
            >
              <GraduationCap
                aria-hidden
                className="size-4 text-muted-foreground"
                strokeWidth={1.5}
              />
              {t("menu.tutorial")}
            </button>
          )}

          <div className="my-1 h-px bg-border" />
          <button
            type="button"
            disabled={signingOut}
            onClick={() => startSignOut(() => signOutAction(locale as "pt" | "en"))}
            className="flex h-10 items-center gap-2.5 rounded-md px-2 text-left transition-colors duration-(--duration-fast) hover:bg-accent disabled:opacity-60"
          >
            <LogOut aria-hidden className="size-4 text-muted-foreground" strokeWidth={1.5} />
            {signingOut ? t("menu.signingOut") : t("menu.signOut")}
          </button>
        </PopoverContent>
      </Popover>
      {summaryInstructions !== null && (
        <InstructionsSheet
          open={instructionsOpen}
          onOpenChange={setInstructionsOpen}
          initial={instructions}
          onSaved={setInstructions}
          returnFocus={() => triggerRef.current?.focus()}
        />
      )}
      {calendar && (
        <CalendarSheet
          open={calendarOpen}
          onOpenChange={setCalendarOpen}
          calendar={calendar}
          returnFocus={() => triggerRef.current?.focus()}
        />
      )}
      <ChangePasswordSheet
        open={passwordOpen}
        onOpenChange={setPasswordOpen}
        returnFocus={() => triggerRef.current?.focus()}
      />
    </>
  );
}
