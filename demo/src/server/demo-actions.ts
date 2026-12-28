import type { AppLocale } from "@/i18n/routing";
import { demoUserFor, type DemoRole } from "@/server/demo/copies";
import { recallClient } from "@/server/integrations/recall";
import type { SimulatedRecallClient } from "@/server/integrations/recall/simulated";
import calendars from "../../generated/calendars.json";
import { hrefFor, matchPath, otherLocalePath, withoutBase, type Route } from "../paths";
import { router, START } from "../router";
import { restoreCalendars } from "./calendars";
import { openDatabase, prisma } from "./db";
import { writesDone } from "./pending";
import { signInAs } from "./session";

// The demo actions, without a server: a single sample company, in this page.

let companyId = "";

/**
 * Opens the in-memory database, with the sample company; starts as admin. `locale` is the language
 * on the screen: the exported files come in it.
 */
export async function openDemo(locale: AppLocale) {
  await openDatabase();
  restoreCalendars(recallClient({ demo: true }) as SimulatedRecallClient, calendars as never);
  const company = await prisma.company.findFirstOrThrow({ where: { isDemo: true } });
  companyId = company.id;
  await prisma.user.updateMany({ where: { member: { companyId } }, data: { locale } });
  // The guided tour begins on the Calendar: whoever comes straight to another screen (a link, a
  // reload) stays there, and opens it from the banner.
  if (comesStraightToAScreen()) await tourSeen();
  signInAs((await demoUserFor(prisma, companyId, "ADMIN"))!);
}

const SCREENS_WITHOUT_TOUR = new Set<Route>([
  "/history",
  "/tasks",
  "/management",
  "/meetings/[id]",
]);
function comesStraightToAScreen() {
  const pathname = withoutBase(window.location.pathname);
  const locale = pathname.split("/")[1] as AppLocale;
  // "/en/tarefas" also counts: the router opens it as "/en/tasks".
  const translated = matchPath(pathname) ? null : otherLocalePath(pathname, locale);
  const match = matchPath(translated ? withoutBase(translated) : pathname);
  return match !== null && SCREENS_WITHOUT_TOUR.has(match.route);
}

const tourSeen = () =>
  prisma.user.updateMany({
    where: { member: { companyId }, tutorialSeenAt: null },
    data: { tutorialSeenAt: new Date() },
  });

export type DemoResult = { ok: false; error: "generic" };

/** "Ver como" (view as): switches to the person with that role and opens the Calendar. */
export async function switchDemoRoleAction(
  locale: AppLocale,
  role: DemoRole,
): Promise<{ ok: boolean }> {
  try {
    // What the previous person was saving stays in their name.
    await writesDone();
    const userId = await demoUserFor(prisma, companyId, role);
    if (!userId) return { ok: false };
    // As in the app: the tour opens by itself only on entry, and the exports come in the language
    // on the screen.
    await tourSeen();
    await prisma.user.update({ where: { id: userId }, data: { locale } });
    signInAs(userId);
  } catch (error) {
    console.error(error);
    return { ok: false };
  }
  router.push(START);
  return { ok: true };
}

/** The exit button of the banner, here "Recomeçar" (start over): reopens the page. */
export async function leaveDemoAction(locale: AppLocale): Promise<void> {
  window.location.assign(hrefFor("/demo", locale));
}
