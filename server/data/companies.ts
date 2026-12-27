import "server-only";
import type { CompanyStatus } from "@/generated/prisma/client";
import { startOfMonthInLisbon } from "@/lib/dates";
import { prisma } from "./db";

// Developer panel: the platform's companies, without meetings, transcripts or summaries. It is the
// only read outside the scope of a company, so only someone already confirmed as developer uses it.

export type CompanyRow = {
  id: string;
  name: string;
  status: CompanyStatus;
  createdAt: Date;
  suspendedAt: Date | null;
  deletionScheduledAt: Date | null;
  /** The first admin (the oldest). */
  admin: { name: string; email: string } | null;
  activeUsers: number;
  invites: number;
  /** Minutes recorded this month (basis for the Recall.ai cost). */
  recordedMinutesThisMonth: number;
  /** The most recent sign-in of someone in the company. */
  lastSeenAt: Date | null;
};

export async function loadCompanies(now: Date = new Date()): Promise<CompanyRow[]> {
  const since = startOfMonthInLisbon(now);
  const companies = await prisma.company.findMany({
    // Visitors' demo copies are temporary and do not appear.
    where: { isDemo: false },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      name: true,
      status: true,
      createdAt: true,
      suspendedAt: true,
      deletionScheduledAt: true,
      members: {
        orderBy: { createdAt: "asc" },
        select: {
          access: true,
          status: true,
          lastSeenAt: true,
          user: { select: { name: true, email: true } },
        },
      },
      // Basis for the Recall.ai cost: the recorded time of this month's meetings.
      meetings: { where: { createdAt: { gte: since } }, select: { recordedSeconds: true } },
    },
  });
  return companies.map(({ members, meetings, ...company }) => {
    const admin = members.find((m) => m.access === "ADMIN");
    const seen = members
      .map((m) => m.lastSeenAt)
      .filter((d): d is Date => d !== null)
      .sort((a, b) => b.getTime() - a.getTime());
    return {
      ...company,
      admin: admin ? { name: admin.user.name, email: admin.user.email } : null,
      activeUsers: members.filter((m) => m.status === "ACTIVE").length,
      invites: members.filter((m) => m.status === "INVITED").length,
      recordedMinutesThisMonth: Math.round(
        meetings.reduce((sum, m) => sum + m.recordedSeconds, 0) / 60,
      ),
      lastSeenAt: seen[0] ?? null,
    };
  });
}
