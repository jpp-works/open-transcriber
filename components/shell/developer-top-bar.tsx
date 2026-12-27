import { getTranslations } from "next-intl/server";
import { AppLogo } from "@/components/common/app-logo";
import { requireDeveloper } from "@/server/auth/guards";
import { AvatarMenu } from "./avatar-menu";
import { TopBar } from "./top-bar";

/** Simplified bar of the platform panel: no bell and no tabs. */
export async function DeveloperTopBar() {
  const [ctx, t, app] = await Promise.all([
    requireDeveloper(),
    getTranslations("Shell"),
    getTranslations("App"),
  ]);
  return (
    <TopBar
      start={
        <div className="flex items-center gap-4">
          <AppLogo name={app("name")} />
          <span className="rounded-sm bg-secondary px-2 py-0.5 text-xs font-semibold text-secondary-foreground">
            {t("developerBadge")}
          </span>
        </div>
      }
      end={
        <AvatarMenu
          name={ctx.name}
          email={ctx.email}
          notificationEmails={null}
          summaryInstructions={null}
        />
      }
    />
  );
}
