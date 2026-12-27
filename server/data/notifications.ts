import "server-only";
import type { NotificationType } from "@/generated/prisma/client";
import type { VersionChange } from "@/server/meetings/versions";
import type { ScopedDb } from "./scoped";

// The bell's notification centre. Always reads with the company-scoped client and only the person's
// own notifications.

/** How many notifications the bell shows (the most recent). */
const RECENT_LIMIT = 30;

/**
 * Data stored with each notification, for its text. by: id of the member who acted (the name is
 * read now, to follow name changes); meeting: meeting title; task: task text; reason: why "The
 * assistant did not join" (translated in the interface; minutes for the waiting room); note: what
 * changed (summary updated), or an old reason already as text.
 */
export type NotificationData = {
  by?: string;
  /** Summary updated: what changed (SummaryChanges codes). */
  changes?: VersionChange[];
  meeting?: string;
  task?: string;
  note?: string;
  reason?: string;
  minutes?: number;
};

export type NotificationView = {
  id: string;
  type: NotificationType;
  /** Related record (Meeting, Task), to open the right screen. */
  entityType: string;
  entityId: string;
  createdAt: Date;
  unread: boolean;
  /** Name of whoever did the action. */
  by: string | null;
  meeting?: string;
  task?: string;
  note?: string;
  reason?: string;
  minutes?: number;
  changes?: VersionChange[];
};

export async function countUnreadNotifications(db: ScopedDb, memberId: string) {
  return db.notification.count({ where: { recipientId: memberId, readAt: null } });
}

/** The person's notifications, newest to oldest. */
export async function loadNotifications(
  db: ScopedDb,
  memberId: string,
): Promise<NotificationView[]> {
  const rows = await db.notification.findMany({
    where: { recipientId: memberId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: RECENT_LIMIT,
  });
  const data = (row: (typeof rows)[number]) => (row.data ?? {}) as NotificationData;
  const memberIds = [...new Set(rows.flatMap((row) => data(row).by ?? []))];
  const members = await db.member.findMany({
    where: { id: { in: memberIds } },
    select: { id: true, user: { select: { name: true } } },
  });
  const names = new Map(members.map((m) => [m.id, m.user.name]));

  return rows.map((row) => {
    const { by, ...rest } = data(row);
    return {
      id: row.id,
      type: row.type,
      entityType: row.entityType,
      entityId: row.entityId,
      createdAt: row.createdAt,
      unread: row.readAt === null,
      by: (by && names.get(by)) ?? null,
      ...rest,
    };
  });
}

/** Marks the given ones (or all) as read. Returns how many changed. */
export async function markNotificationsRead(
  db: ScopedDb,
  memberId: string,
  ids: string[] | "all",
  now: Date = new Date(),
) {
  const { count } = await db.notification.updateMany({
    where: {
      recipientId: memberId,
      readAt: null,
      ...(ids !== "all" && { id: { in: ids } }),
    },
    data: { readAt: now },
  });
  return count;
}
