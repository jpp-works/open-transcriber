import "server-only";
import { formatLongDate, formatMeetingDay } from "@/lib/format/dates";
import { displayName } from "@/lib/format/names";
import type { AppLocale } from "@/i18n/routing";
import { forCompany, prisma } from "@/server/data/db";
import { sendEmail } from "@/server/email/send";
import { meetingSummaryEmail } from "@/server/email/templates";
import { clock } from "@/server/integrations/anthropic/prompt";
import { PLATFORM_LABEL } from "@/server/meetings/platform";
import { SEGMENT_ORDER } from "@/server/meetings/segments";
import { contentOf } from "@/server/meetings/versions";
import type { ExternalShare, SharedParts } from "./auto-share";

// A meeting by email to external people: the current summary (and, if included, the tasks and the
// transcript), with replies going to whoever shared it, and a record of each send. Used in manual
// sharing (Share) and in auto-sharing (rules).

export type EmailSharer = { memberId: string; name: string; email: string };

export async function emailMeeting(input: {
  companyId: string;
  meetingId: string;
  emails: string[];
  include: SharedParts;
  sharer: EmailSharer;
  locale: AppLocale;
  timeZone: string;
  automatic?: boolean;
}) {
  const { companyId, meetingId, include, locale } = input;
  const db = forCompany(companyId);
  const meeting = await db.meeting.findFirstOrThrow({
    where: { id: meetingId },
    include: {
      summaryVersions: { orderBy: { number: "desc" }, take: 1 },
      tasks: {
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        include: { owner: { select: { user: { select: { name: true } } } } },
      },
      segments: include.transcript ? { orderBy: SEGMENT_ORDER } : false,
    },
  });
  // Nothing leaves the demo: the send is recorded, but no email goes out.
  const company = await db.company.findFirstOrThrow({ select: { isDemo: true } });
  const version = meeting.summaryVersions[0];
  const content = version ? contentOf(version) : null;
  const data = {
    meeting: meeting.title,
    sharer: { name: input.sharer.name, email: input.sharer.email },
    date: formatMeetingDay(meeting.startAt ?? meeting.createdAt, locale, input.timeZone),
    platform: PLATFORM_LABEL[meeting.platform],
    paragraphs: include.summary ? (content?.paragraphs ?? []) : null,
    decisions: include.summary
      ? (content?.decisions ?? []).map((d) => ({
          text: d.text,
          ...((d.speaker || d.startMs !== null) && {
            detail: [
              d.speaker && displayName(d.speaker),
              d.startMs !== null ? clock(d.startMs) : null,
            ]
              .filter(Boolean)
              .join(" · "),
          }),
        }))
      : null,
    tasks: include.tasks
      ? meeting.tasks.map((t) => ({
          text: t.text,
          owner: t.owner.user.name,
          mentioned: t.mentionedName,
          due: t.dueDate ? formatLongDate(t.dueDate.toISOString().slice(0, 10), locale) : null,
        }))
      : null,
    transcript: include.transcript
      ? meeting.segments
          .map((s) => `[${clock(s.startMs)}] ${displayName(s.speaker)}: ${s.text}`)
          .join("\n")
      : null,
    // The landing page in the email's language.
    creditUrl: `${process.env.BETTER_AUTH_URL ?? ""}/${locale}`,
  };
  for (const to of input.emails) {
    if (!company.isDemo) await sendEmail(await meetingSummaryEmail(to, locale, data));
    await db.emailShare.create({
      data: {
        companyId,
        meetingId,
        email: to,
        sharedById: input.sharer.memberId,
        includeSummary: include.summary,
        includeTasks: include.tasks,
        includeTranscript: include.transcript,
        versionNumber: version?.number ?? null,
        automatic: input.automatic ?? false,
      },
    });
  }
}

/**
 * Auto-sharing by email: on behalf of whoever sent the assistant, in that person's language and
 * the company's time zone.
 */
export async function emailAutoShares(meetingId: string, shares: ExternalShare[]) {
  const meeting = await prisma.meeting.findUniqueOrThrow({
    where: { id: meetingId },
    select: {
      companyId: true,
      company: { select: { timeZone: true } },
      sentBy: { select: { id: true, user: { select: { name: true, email: true, locale: true } } } },
    },
  });
  const { user } = meeting.sentBy;
  for (const share of shares) {
    await emailMeeting({
      companyId: meeting.companyId,
      meetingId,
      emails: share.emails,
      include: share.include,
      sharer: { memberId: meeting.sentBy.id, name: user.name, email: user.email },
      locale: user.locale === "en" ? "en" : "pt",
      timeZone: meeting.company.timeZone,
      automatic: true,
    });
  }
}
