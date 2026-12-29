"use client";

import { CalendarDays, History, SlidersHorizontal, SquareCheckBig } from "lucide-react";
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

const ICON = {
  agenda: CalendarDays,
  history: History,
  tasks: SquareCheckBig,
  management: SlidersHorizontal,
} as const;

/** Name of each screen (Shell.nav), also used in the meeting's "back" link. */
export const SCREEN_LABEL: Record<OriginScreen, NavItem["label"]> = {
  "/calendar": "agenda",
  "/history": "history",
  "/tasks": "tasks",
  "/management": "management",
};

// Top bar tabs: 36 px pills; the active one in blue-tint with primary text at 700, the others in
// muted-foreground at 500. Prefetched when they appear (Next Link). On a phone the same list sits at
// the bottom of the screen, with an icon above each name.
export function MainNav({ items }: { items: NavItem[] }) {
  const t = useTranslations("Shell");
  const pathname = usePathname();
  const origin = useLastScreen();

  return (
    <nav
      aria-label={t("navLabel")}
      data-tab-bar
      className="flex min-w-0 items-center gap-1.5 md:max-lg:shrink-0 max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:grid max-md:auto-cols-fr max-md:grid-flow-col max-md:gap-0 max-md:border-t max-md:bg-card max-md:px-2 max-md:pt-1.5 max-md:pb-[calc(6px+env(safe-area-inset-bottom))]"
    >
      {items.map((item) => {
        // Inside a meeting, the screen it was opened from stays marked; without an origin, the
        // Calendar.
        const active =
          pathname === item.href ||
          pathname.startsWith(`${item.href}/`) ||
          (pathname.startsWith("/meetings/") && item.href === origin.pathname);
        const Icon = ICON[item.label];
        return (
          <Link
            key={item.href}
            href={item.href}
            data-tour={`nav-${item.label}`}
            aria-current={active ? "page" : undefined}
            className={cn(
              "inline-flex h-9 items-center rounded-full px-3.5 text-sm whitespace-nowrap transition-colors duration-(--duration-fast) ease-out outline-none focus-visible:ring-3 focus-visible:ring-ring/30",
              "max-md:h-12 max-md:flex-col max-md:justify-center max-md:gap-0.5 max-md:rounded-md max-md:bg-transparent max-md:px-0 max-md:text-[11px] max-md:leading-4",
              active
                ? "bg-blue-tint font-bold text-primary"
                : "font-medium text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <span
              aria-hidden
              className={cn(
                "inline-flex h-7 w-14 items-center justify-center rounded-full md:hidden",
                active && "bg-blue-tint",
              )}
            >
              <Icon className="size-[18px]" strokeWidth={1.75} />
            </span>
            {t(`nav.${item.label}`)}
          </Link>
        );
      })}
    </nav>
  );
}
