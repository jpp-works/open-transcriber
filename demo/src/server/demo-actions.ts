import type { AppLocale } from "@/i18n/routing";
import { demoUserFor, type DemoRole } from "@/server/demo/copies";
import { recallClient } from "@/server/integrations/recall";
import type { SimulatedRecallClient } from "@/server/integrations/recall/simulated";
import calendars from "../../generated/calendars.json";
import { hrefFor } from "../paths";
import { router, START } from "../router";
import { restoreCalendars } from "./calendars";
import { openDatabase, prisma } from "./db";
import { writesDone } from "./pending";
import { signInAs } from "./session";

// The demo actions, without a server: a single sample company, in this page.

let companyId = "";

/** Opens the in-memory database, with the sample company; starts as admin. */
export async function openDemo() {
  await openDatabase();
  restoreCalendars(recallClient({ demo: true }) as SimulatedRecallClient, calendars as never);
  const company = await prisma.company.findFirstOrThrow({ where: { isDemo: true } });
  companyId = company.id;
  signInAs((await demoUserFor(prisma, companyId, "ADMIN"))!);
}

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
    await prisma.user.updateMany({
      where: { member: { companyId }, tutorialSeenAt: null },
      data: { tutorialSeenAt: new Date() },
    });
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
