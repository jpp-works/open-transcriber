import type { AppPathname } from "@/i18n/routing";
import type { SessionCtx } from "./context";

/** Where each person goes after signing in. */
export function landingFor(ctx: Pick<SessionCtx, "kind" | "mustChangePassword">): AppPathname {
  if (ctx.mustChangePassword) return "/new-password";
  if (ctx.kind === "developer") return "/developer";
  return "/calendar";
}
