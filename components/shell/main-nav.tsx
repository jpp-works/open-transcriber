"use client";

import { useTranslations } from "next-intl";
import { useLastScreen } from "@/components/shell/last-screen";
import { Link, usePathname } from "@/i18n/navigation";
import type { AppPathname } from "@/i18n/routing";
import type { OriginScreen } from "@/lib/last-screen";
import { cn } from "@/lib/utils";

export type NavItem = {
  href: AppPathname;
  label: "agenda" | "history" | "tasks" | "management";
};

/** Name of each screen (Shell.nav), also used in the meeting's "back" link. */
export const SCREEN_LABEL: Record<OriginScreen, NavItem["label"]> = {
  "/calendar": "agenda",
  "/history": "history",
  "/tasks": "tasks",
  "/management": "management",
};

// Top bar tabs: 36 px pills; the active one in blue-tint with primary text at 700, the others in
// muted-foreground at 500. Prefetched when they appear (Next Link).
export function MainNav({ items }: { items: NavItem[] }) {
  const t = useTranslations("Shell");
  const pathname = usePathname();
  const origin = useLastScreen();

  return (
    <nav aria-label={t("navLabel")} className="flex min-w-0 items-center gap-1.5">
      {items.map((item) => {
        // Inside a meeting, the screen it was opened from stays marked; without an origin, the
        // Calendar.
        const active =
          pathname === item.href ||
          pathname.startsWith(`${item.href}/`) ||
          (pathname.startsWith("/meetings/") && item.href === origin.pathname);
        return (
          <Link
            key={item.href}
            href={item.href}
            data-tour={`nav-${item.label}`}
            aria-current={active ? "page" : undefined}
            className={cn(
              "inline-flex h-9 items-center rounded-full px-3.5 text-sm whitespace-nowrap transition-colors duration-(--duration-fast) ease-out outline-none focus-visible:ring-3 focus-visible:ring-ring/30",
              active
                ? "bg-blue-tint font-bold text-primary"
                : "font-medium text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            {t(`nav.${item.label}`)}
          </Link>
        );
      })}
    </nav>
  );
}
