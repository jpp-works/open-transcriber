import { getLocale, getTranslations } from "next-intl/server";
import { AppLogo } from "@/components/common/app-logo";
import { describeChanges } from "@/lib/format/changes";
import { logoUrl } from "@/lib/logo";
import { requireMember } from "@/server/auth/guards";
import { navItemsFor } from "@/server/auth/navigation";
import { availableProviders } from "@/server/calendars/providers";
import { forCompany, prisma } from "@/server/data/db";
import { tourMeetingId } from "@/server/data/meetings";
import { loadSettings } from "@/server/meetings/settings";
import { countUnreadNotifications, loadNotifications } from "@/server/data/notifications";
import { AvatarMenu } from "./avatar-menu";
import { CompanyMark } from "./company-mark";
import { DemoBanner, DemoSignIn } from "./demo-banner";
import { MainNav } from "./main-nav";
import { notificationItems } from "./notification-items";
import { NotificationsBell } from "./notifications-bell";
import { TopBar } from "./top-bar";
import { Tutorial } from "./tutorial";

/**
 * Top bar of the company area. The company logo only appears when the admin turns it on and has
 * uploaded one (Admin → Settings); otherwise just the app name.
 */
export async function MemberTopBar() {
  const [ctx, t, changes, app, locale] = await Promise.all([
    requireMember(),
    getTranslations("Shell.notifications"),
    getTranslations("SummaryChanges"),
    getTranslations("App"),
    getLocale(),
  ]);
  const db = forCompany(ctx.companyId);
  const [member, notifications, unreadCount, settings, connection, user, tourMeeting] =
    await Promise.all([
      db.member.findUniqueOrThrow({
        where: { id: ctx.memberId },
        select: { notificationEmails: true, summaryInstructions: true },
      }),
      loadNotifications(db, ctx.memberId),
      countUnreadNotifications(db, ctx.memberId),
      loadSettings(prisma, ctx.companyId),
      db.calendarConnection.findFirst({
        where: { memberId: ctx.memberId, status: { not: "DISCONNECTED" } },
        select: { platform: true, email: true },
      }),
      prisma.user.findUniqueOrThrow({
        where: { id: ctx.userId },
        select: { tutorialSeenAt: true },
      }),
      tourMeetingId(db, ctx),
    ]);
  // "My calendar": the providers the admin enabled and that exist in this environment.
  const available = availableProviders(process.env, ctx.isDemo);
  const providers = (["MICROSOFT", "GOOGLE"] as const).filter(
    (p) =>
      available[p] && (p === "GOOGLE" ? settings.calendars.google : settings.calendars.microsoft),
  );
  const calendar =
    connection || providers.length ? { connected: connection, providers: [...providers] } : null;
  const companyLogo = ctx.companyShowLogo ? logoUrl(ctx.companyLogoKey) : null;

  return (
    <>
      <TopBar
        start={
          <>
            <div className="flex items-center gap-4 max-lg:min-w-0 max-md:gap-3">
              <AppLogo name={app("name")} />
              {companyLogo && <CompanyMark name={ctx.companyName} src={companyLogo} />}
            </div>
            <MainNav items={navItemsFor(ctx)} />
          </>
        }
        end={
          <>
            <NotificationsBell
              items={notificationItems(
                notifications,
                t,
                locale as "pt" | "en",
                new Date(),
                ctx.companyTimeZone,
                (list) => describeChanges(list, (key, values) => changes(key as "text", values)),
              )}
              unreadCount={unreadCount}
            />
            {/* In the demo, "Sign in" in place of the avatar (the visitor has no account). */}
            {ctx.isDemo ? (
              <DemoSignIn />
            ) : (
              <AvatarMenu
                name={ctx.name}
                email={ctx.email}
                notificationEmails={member.notificationEmails}
                summaryInstructions={member.summaryInstructions ?? ""}
                calendar={calendar}
                tutorial
              />
            )}
          </>
        }
      />
      {ctx.isDemo && <DemoBanner key={ctx.role} role={ctx.role} />}
      {/* Guided tour: opens by itself on first access (and on entering the demo). */}
      <Tutorial
        key={`tutorial-${ctx.role}`}
        userId={ctx.userId}
        role={ctx.role}
        demo={ctx.isDemo}
        meetingId={tourMeeting}
        autoStart={user.tutorialSeenAt === null}
      />
    </>
  );
}
