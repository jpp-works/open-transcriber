import type { AccessRole, MemberStatus } from "@/generated/prisma/client";
import { cn } from "@/lib/utils";

// Pieces of the users table.

/** Access: Admin in solid primary, PM in status-tint, User in secondary. */
export function AccessBadge({ access, label }: { access: AccessRole; label: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-6 items-center rounded-full px-2.5 text-xs font-semibold whitespace-nowrap",
        access === "ADMIN" && "bg-primary text-primary-foreground",
        access === "PM" && "bg-status-tint text-primary",
        access === "USER" && "bg-secondary text-secondary-foreground",
      )}
    >
      {label}
    </span>
  );
}

const DOT: Record<MemberStatus, string> = {
  ACTIVE: "bg-success",
  INVITED: "bg-warning",
  INACTIVE: "bg-muted-foreground",
};

/** Status with a coloured dot (always with the text, never colour alone). */
export function StatusLabel({ status, label }: { status: MemberStatus; label: string }) {
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      <span aria-hidden className={cn("size-2 rounded-full", DOT[status])} />
      {label}
    </span>
  );
}
