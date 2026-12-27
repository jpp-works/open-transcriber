"use client";

import { useTransition } from "react";
import { useParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { usePathname, useRouter } from "@/i18n/navigation";
import { routing, type AppLocale } from "@/i18n/routing";
import { SegmentedControl } from "./segmented-control";

// PT/EN switcher. With `save`, stores the language on the person first (avatar menu); on the
// sign-in screen it only changes the URL.
export function LocaleSwitcher({
  className,
  size,
  save,
}: {
  className?: string;
  size?: "default" | "sm";
  save?: (locale: AppLocale) => Promise<void>;
}) {
  const t = useTranslations("LocaleSwitcher");
  const locale = useLocale() as AppLocale;
  const pathname = usePathname();
  const router = useRouter();
  const params = useParams();
  const [isPending, startTransition] = useTransition();

  const change = (next: AppLocale) =>
    startTransition(async () => {
      await save?.(next);
      // With the current route's parameters and whatever follows the "?" (the open week, the tab,
      // the reset-password token), so switching language keeps the same view. Read on click,
      // without useSearchParams, so the sign-in screens stay static.
      const query = Object.fromEntries(new URLSearchParams(window.location.search));
      router.replace(
        // @ts-expect-error -- the parameters come from the route itself, so they match the pathname
        { pathname, params, query },
        { locale: next },
      );
    });

  return (
    <SegmentedControl
      label={t("label")}
      value={locale}
      options={routing.locales.map((value) => ({ value, label: t(value) }))}
      onChange={change}
      disabled={isPending}
      size={size}
      className={className}
    />
  );
}
