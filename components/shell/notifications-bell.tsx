"use client";

import { useOptimistic, useState, useTransition } from "react";
import { Bell } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { markNotificationsReadAction } from "@/server/actions/notifications";
import type { NotificationItem } from "./notification-items";
import { showToast } from "./toaster";

type Read = { all: boolean; ids: ReadonlySet<string> };
const addRead = (read: Read, ids: string[] | "all"): Read =>
  ids === "all"
    ? { all: true, ids: read.ids }
    : { all: read.all, ids: new Set([...read.ids, ...ids]) };

// Bell and notification centre: red dot when there are unread ones, unread ones highlighted, "Mark
// all as read". Clicking a notification marks it as read and opens the related record. Marking is
// optimistic: it changes right away and goes back if the server fails.
export function NotificationsBell({
  items,
  unreadCount,
}: {
  items: NotificationItem[];
  /** Total unread (there may be more than those shown). */
  unreadCount: number;
}) {
  const t = useTranslations("Shell.notifications");
  const toasts = useTranslations("Toasts");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [read, setRead] = useState<Read>({ all: false, ids: new Set() });
  const [optimisticRead, markOptimistic] = useOptimistic(read, addRead);
  const [, startTransition] = useTransition();

  const isUnread = (item: NotificationItem) =>
    item.unread && !optimisticRead.all && !optimisticRead.ids.has(item.id);
  const shownUnread = items.filter((item) => item.unread).length;
  const unread = optimisticRead.all
    ? 0
    : items.filter(isUnread).length + Math.max(0, unreadCount - shownUnread);

  const markRead = (ids: string[] | "all") => {
    markOptimistic(ids);
    return markNotificationsReadAction(ids)
      .catch(() => ({ ok: false }))
      .then((result) => {
        if (result.ok) setRead((current) => addRead(current, ids));
        else showToast("error", toasts("saveFailed.title"), toasts("saveFailed.description"));
      });
  };

  const openItem = (item: NotificationItem) => {
    setOpen(false);
    startTransition(async () => {
      router.push(item.href);
      if (isUnread(item)) await markRead([item.id]);
    });
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        data-tour="bell"
        aria-label={t("bell", { count: unread })}
        className="relative inline-flex size-10 items-center justify-center rounded-md text-foreground outline-none transition-colors duration-(--duration-fast) hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/30 data-[state=open]:bg-accent"
      >
        <Bell aria-hidden className="size-5" strokeWidth={1.5} />
        {unread > 0 && (
          <span
            aria-hidden
            data-testid="unread-dot"
            className="absolute top-2 right-2 size-2 rounded-full bg-destructive"
          />
        )}
      </PopoverTrigger>
      <PopoverContent
        collisionPadding={16}
        className="w-[360px] max-w-(--radix-popover-content-available-width) gap-0.5"
        aria-labelledby="notifications-title"
        // Right below the top bar (64 px).
        sideOffset={12}
        // Focus goes to the panel and not to "Mark all as read": opening is not choosing that
        // action. Tab reaches the buttons next.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement).focus();
        }}
      >
        <div className="mb-1 flex items-center justify-between gap-2 border-b px-2 pt-2 pb-3">
          <span id="notifications-title" className="font-semibold">
            {t("title")}
          </span>
          <button
            type="button"
            disabled={unread === 0}
            onClick={() => startTransition(() => markRead("all"))}
            className="rounded-sm text-xs font-medium text-primary outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/30 disabled:text-muted-foreground disabled:no-underline"
          >
            {t("markAll")}
          </button>
        </div>

        {items.length === 0 ? (
          <p className="px-2 py-6 text-center text-muted-foreground">{t("empty")}</p>
        ) : (
          <ul className="flex max-h-[min(480px,70vh)] flex-col gap-0.5 overflow-y-auto">
            {items.map((item) => {
              const unreadItem = isUnread(item);
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    data-unread={unreadItem || undefined}
                    onClick={() => openItem(item)}
                    className={cn(
                      "flex w-full items-start gap-2.5 rounded-md px-2 py-2.5 text-left outline-none transition-colors duration-(--duration-fast) hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/30",
                      unreadItem && "bg-status-tint",
                    )}
                  >
                    <span
                      aria-hidden
                      className={cn(
                        "mt-1.5 size-2 shrink-0 rounded-full",
                        unreadItem ? "bg-primary" : "bg-transparent",
                      )}
                    />
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className={unreadItem ? "font-semibold" : undefined}>{item.title}</span>
                      {item.note && (
                        <span className="text-xs text-muted-foreground">
                          {t("quote", { text: item.note })}
                        </span>
                      )}
                      <span className="text-xs text-muted-foreground">{item.when}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}
