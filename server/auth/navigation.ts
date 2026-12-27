import type { NavItem } from "@/components/shell/main-nav";
import type { SessionCtx } from "./context";
import { ctxCan } from "./context";

// Top bar tabs: Calendar, History and Tasks for everyone; Admin only for the admin.
export function navItemsFor(ctx: SessionCtx): NavItem[] {
  if (ctx.kind !== "member") return [];
  const items: NavItem[] = [
    { href: "/calendar", label: "agenda" },
    { href: "/history", label: "history" },
    { href: "/tasks", label: "tasks" },
  ];
  if (ctxCan(ctx, "management.access")) items.push({ href: "/management", label: "management" });
  return items;
}
