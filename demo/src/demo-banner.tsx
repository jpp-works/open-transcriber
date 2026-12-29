"use client";

import { useTransition } from "react";
import { RotateCcw } from "lucide-react";
import { useLocale } from "next-intl";
import { LocaleSwitcher } from "@/components/common/locale-switcher";
import { stopTutorial } from "@/components/shell/tutorial";
import { Button } from "@/components/ui/button";
import type { AppLocale } from "@/i18n/routing";
import { leaveDemoAction } from "@/server/actions/demo";
import { setLocaleAction } from "@/server/actions/profile";
import { TEXTS } from "./texts";

// The banner is the app's own; its exit button starts over (messages.ts, server/demo-actions.ts).
export { DemoBanner } from "@/components/shell/demo-banner";

/**
 * In place of "Entrar" (there is no sign-in here): the language, also used by the exports. On a phone
 * the banner leaves its exit button to "Entrar", so "Recomeçar" (start over) comes here.
 */
export function DemoSignIn() {
  const locale = useLocale() as AppLocale;
  const [pending, startTransition] = useTransition();
  return (
    <>
      <LocaleSwitcher size="sm" className="ml-2" save={setLocaleAction} />
      <Button
        variant="ghost"
        size="icon-lg"
        className="size-10 md:hidden"
        aria-label={TEXTS[locale].restart}
        disabled={pending}
        onClick={() => {
          stopTutorial();
          startTransition(() => leaveDemoAction(locale));
        }}
      >
        <RotateCcw strokeWidth={1.5} className="size-5" aria-hidden />
      </Button>
    </>
  );
}
