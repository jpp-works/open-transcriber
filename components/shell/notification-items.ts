import type { getTranslations } from "next-intl/server";
import type { AppLocale, AppPathname } from "@/i18n/routing";
import { formatWhen } from "@/lib/format/dates";
import { FAILURE_REASONS, type FailureReason } from "@/server/meetings/failure";
import type { NotificationView } from "@/server/data/notifications";
import type { VersionChange } from "@/server/meetings/versions";

// Text of each bell notification, built from its type and data: title, quoted note when there is
// one, and when it happened.

export type NotificationItem = {
  id: string;
  title: string;
  note?: string;
  when: string;
  unread: boolean;
  /** The screen it opens. */
  href: NotificationHref;
};

export type NotificationHref = AppPathname | { pathname: "/meetings/[id]"; params: { id: string } };

type Translate = Awaited<ReturnType<typeof getTranslations<"Shell.notifications">>>;

// Summary ready, shared and summary updated open the meeting; bot did not join opens History; task
// assigned opens Tasks.
function hrefFor(view: NotificationView): NotificationHref {
  if (view.type === "TASK_ASSIGNED") return "/tasks";
  if (view.type === "BOT_FAILED" || view.entityType !== "Meeting") return "/history";
  return { pathname: "/meetings/[id]", params: { id: view.entityId } };
}

export function notificationItems(
  views: NotificationView[],
  t: Translate,
  locale: AppLocale,
  now: Date = new Date(),
  timeZone?: string,
  /** "Changed 1 decision" (summary updated). */
  describe?: (changes: VersionChange[]) => string,
): NotificationItem[] {
  return views.map((view) => {
    const values = { name: view.by ?? t("someone"), meeting: view.meeting ?? "" };
    const reason = (FAILURE_REASONS as readonly string[]).includes(view.reason ?? "")
      ? (view.reason as FailureReason)
      : null;
    const note =
      view.type === "TASK_ASSIGNED"
        ? view.task
        : reason
          ? t(`reasons.${reason}`, { minutes: view.minutes ?? 10 })
          : view.changes?.length && describe
            ? describe(view.changes)
            : view.note;
    return {
      id: view.id,
      title: t(`types.${view.type}`, values),
      ...(note && { note }),
      when: formatWhen(view.createdAt, locale, now, timeZone),
      unread: view.unread,
      href: hrefFor(view),
    };
  });
}
