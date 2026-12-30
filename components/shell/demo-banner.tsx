"use client";

import { useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { SegmentedControl } from "@/components/common/segmented-control";
import { showToast } from "@/components/shell/toaster";
import { Button } from "@/components/ui/button";
import type { AppLocale } from "@/i18n/routing";
import { leaveDemoAction, switchDemoRoleAction } from "@/server/actions/demo";
import type { DemoRole } from "@/server/demo/copies";
import { startTutorial, stopTutorial } from "./tutorial";

const ROLES: DemoRole[] = ["USER", "PM", "ADMIN"];

// Demo banner below the top bar: "Demo", the notice, "View as" (switches person within the
// visitor's copy), "View tutorial" (the guided tour) and "Exit demo". On a phone, two lines: the short
// notice with the tutorial, then "View as".
export function DemoBanner({ role }: { role: DemoRole }) {
  const t = useTranslations("Demo.banner");
  const locale = useLocale() as AppLocale;
  // The chosen role is marked right away, while the server switches session.
  const [chosen, setChosen] = useState(role);
  const [pending, startTransition] = useTransition();
  const [leaving, startLeaving] = useTransition();

  const switchTo = (next: DemoRole) => {
    setChosen(next);
    stopTutorial();
    startTransition(async () => {
      // If all goes well the action redirects (never returns here).
      const result = await switchDemoRoleAction(locale, next);
      if (!result.ok) {
        setChosen(role);
        showToast("error", t("switchFailed"));
      }
    });
  };

  return (
    <div
      role="region"
      aria-label={t("label")}
      className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 border-b bg-status-tint px-(--page-margin) py-2 text-sm max-md:grid max-md:grid-cols-[1fr_auto] max-md:gap-x-3 max-md:gap-y-1 max-md:text-xs"
    >
      <span className="inline-flex h-5 items-center rounded-full bg-primary px-2 text-xs font-semibold text-primary-foreground max-md:hidden">
        {t("tag")}
      </span>
      <span className="max-md:hidden">{t("text")}</span>
      <span className="md:hidden">{t("shortText")}</span>
      <span
        className="inline-flex items-center gap-2 max-md:order-1 max-md:col-span-2"
        data-tour="view-as"
      >
        <span className="text-muted-foreground max-[22.4rem]:hidden" aria-hidden>
          {t("viewAs")}
        </span>
        <SegmentedControl
          label={t("viewAs")}
          value={chosen}
          options={ROLES.map((value) => ({ value, label: t(`roles.${value}`) }))}
          onChange={switchTo}
          disabled={pending}
          size="sm"
        />
      </span>
      <Button
        variant="link"
        className="h-auto px-0 font-medium text-primary max-md:h-7 max-md:text-xs"
        onClick={startTutorial}
      >
        {t("tutorial")}
      </Button>
      <Button
        variant="link"
        // On a phone, "Sign in" in the top bar does the same and saves a line here.
        className="h-auto px-0 font-medium text-primary max-md:hidden"
        disabled={leaving}
        onClick={() => {
          stopTutorial();
          startLeaving(() => leaveDemoAction(locale));
        }}
      >
        {t("exit")}
      </Button>
    </div>
  );
}

/** "Sign in", in place of the avatar: ends the visit and opens the real sign-in. */
export function DemoSignIn() {
  const t = useTranslations("Demo.banner");
  const locale = useLocale() as AppLocale;
  const [pending, startTransition] = useTransition();
  return (
    <Button
      className="ml-2 h-9 px-3.5"
      disabled={pending}
      aria-busy={pending}
      onClick={() => {
        stopTutorial();
        startTransition(() => leaveDemoAction(locale));
      }}
    >
      {t("signIn")}
    </Button>
  );
}
