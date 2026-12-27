import "server-only";
import { randomBytes } from "node:crypto";
import type { PrismaClient } from "@/generated/prisma/client";
import { seedDemoContent } from "@/prisma/seed/demo-content";
import { EMAIL_DOMAIN, PEOPLE, type PersonKey } from "@/prisma/seed/example-company";
import { seedExampleCompany } from "@/prisma/seed/write";
import { connectCalendar } from "@/server/calendars/connect";
import type { CalendarDeps } from "@/server/calendars/sync";
import { deleteCompanyOperations } from "@/server/jobs/delete-company";
import { expiresAt } from "./expiry";

// Copies of the demo company, one per visitor: the example company with fictitious meetings,
// summaries and tasks, for that visit only, deleted 2 hours after the last use. The calendars of
// the "View as" people are connected to the simulated Recall.ai.

/** Copies at the same time; above that, "the demo is full". */
export const DEMO_MAX_COPIES = 200;

export type DemoRole = "ADMIN" | "PM" | "USER";
export const DEMO_ROLES: readonly DemoRole[] = ["USER", "PM", "ADMIN"];

/** The person for each role in "View as". */
export const DEMO_PEOPLE: Record<DemoRole, PersonKey> = { ADMIN: "ra", PM: "ms", USER: "jf" };

/** Copies that have not expired yet. */
export function countDemoCopies(db: PrismaClient, now: Date) {
  return db.company.count({ where: { isDemo: true, demoExpiresAt: { gt: now } } });
}

/**
 * New copy; returns the company and the admin account, where the visitor starts. Without
 * `calendar`, the calendars stay disconnected (tests).
 */
export async function createDemoCopy(db: PrismaClient, now: Date, calendar?: CalendarDeps) {
  // Unique emails per copy, on a .test domain (never exists on the internet). The accounts have no
  // usable password: the only way in is through the demo.
  const tag = randomBytes(4).toString("hex");
  const unusable = `demo-${randomBytes(16).toString("hex")}`;
  const { companyId, members, timeZone } = await db.$transaction(
    async (tx) => {
      const company = await seedExampleCompany(
        tx,
        { regular: unusable, temporary: unusable },
        { emailDomain: `demo-${tag}.${EMAIL_DOMAIN}`, now, demoExpiresAt: expiresAt(now) },
      );
      await tx.companySettings.create({
        data: {
          companyId: company.id,
          googleCalendarEnabled: true,
          microsoftCalendarEnabled: true,
        },
      });
      await seedDemoContent(tx, {
        companyId: company.id,
        members: company.memberIds,
        now,
        timeZone: company.timeZone,
      });
      return { companyId: company.id, members: company.memberIds, timeZone: company.timeZone };
    },
    { timeout: 60_000 },
  );
  if (calendar) await connectDemoCalendars(db, calendar, companyId, members, timeZone);
  const admin = await db.member.findUniqueOrThrow({
    where: { id: members[DEMO_PEOPLE.ADMIN].id },
    select: { userId: true },
  });
  return { companyId, adminUserId: admin.userId };
}

/**
 * Connects the (simulated) calendars of the "View as" people and joins the past events to the demo
 * meetings with the same title on that day, so the Calendar does not show them twice; other past
 * ones are hidden. If it fails, the demo opens anyway, without calendars.
 */
async function connectDemoCalendars(
  db: PrismaClient,
  deps: CalendarDeps,
  companyId: string,
  members: Record<PersonKey, { id: string }>,
  timeZone: string,
) {
  try {
    for (const key of Object.values(DEMO_PEOPLE)) {
      const email = await db.user.findFirstOrThrow({
        where: { member: { id: members[key].id } },
        select: { email: true },
      });
      await connectCalendar(deps, {
        companyId,
        memberId: members[key].id,
        connectedById: members[key].id,
        platform: "MICROSOFT",
        refreshToken: "simulado",
        clientId: "simulado",
        clientSecret: "simulado",
        email: email.email,
      });
    }
    const day = (at: Date) => new Intl.DateTimeFormat("en-CA", { timeZone }).format(at);
    const meetings = await db.meeting.findMany({
      where: { companyId },
      select: { id: true, title: true, startAt: true, projectId: true },
    });
    const events = await db.calendarEvent.findMany({
      where: { companyId, meetingId: null, startAt: { lt: new Date() } },
      select: { id: true, title: true, startAt: true },
    });
    for (const event of events) {
      const meeting = meetings.find(
        (m) => m.title === event.title && m.startAt && day(m.startAt) === day(event.startAt),
      );
      // Past events without a demo meeting leave the Calendar (they would be meetings the assistant
      // never attended, which is not what the demo should show).
      await db.calendarEvent.update({
        where: { id: event.id },
        data: meeting
          ? { meetingId: meeting.id, projectId: meeting.projectId }
          : { isDeleted: true },
      });
    }
  } catch (error) {
    console.error("Demo: calendars not connected.", error);
  }
}

/**
 * The account of a role in the copy: the example person (by email), or another active person with
 * that access if the visitor changed or deactivated them in Admin.
 */
export async function demoUserFor(
  db: PrismaClient,
  companyId: string,
  role: DemoRole,
): Promise<string | null> {
  const members = await db.member.findMany({
    where: { companyId, access: role, status: "ACTIVE", company: { isDemo: true } },
    orderBy: { createdAt: "asc" },
    select: { userId: true, user: { select: { email: true } } },
  });
  const local = PEOPLE[DEMO_PEOPLE[role]].email;
  const seeded = members.find((m) => m.user.email.startsWith(`${local}@`));
  return (seeded ?? members[0])?.userId ?? null;
}

/**
 * Deletes the expired copies with everything in them. Returns how many. There are no recordings or
 * files to delete outside the database: nothing leaves the demo.
 */
export async function removeExpiredDemoCopies(db: PrismaClient, now: Date): Promise<number> {
  const expired = await db.company.findMany({
    where: { isDemo: true, demoExpiresAt: { lte: now } },
    select: { id: true },
  });
  for (const { id } of expired) {
    await db.$transaction(await deleteCompanyOperations(db, id));
  }
  return expired.length;
}
