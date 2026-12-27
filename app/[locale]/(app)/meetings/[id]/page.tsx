import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { MeetingView } from "@/components/meeting/meeting-view";
import { ClientMessages } from "@/i18n/client-messages";
import { requireMember } from "@/server/auth/guards";
import { forCompany } from "@/server/data/db";
import { loadMeetingDetail } from "@/server/data/meeting-detail";
import { visibleMeetings } from "@/server/data/meetings";
import { scheduleResume } from "@/server/meetings/summary-runner";

// Meeting: summary, transcript, tasks and participants. Only for those who may see it; for everyone
// else the meeting does not exist (404, without revealing that it does).

type Props = PageProps<"/[locale]/meetings/[id]">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const [{ id }, ctx] = await Promise.all([params, requireMember()]);
  const meeting = await forCompany(ctx.companyId).meeting.findFirst({
    where: { AND: [{ id }, visibleMeetings(ctx)] },
    select: { title: true },
  });
  return { title: meeting?.title };
}

// Anyone who may not see it gets the "not found" page, with no meeting data. (With Cache Components
// the page shell has already gone out with a 200, so the status code is not 404.)
async function Content({
  params,
  searchParams,
}: {
  params: Props["params"];
  searchParams: Props["searchParams"];
}) {
  const [{ id }, ctx, query] = await Promise.all([params, requireMember(), searchParams]);
  // Coming from a search result (?t=ms): opens the transcript at that point.
  const at = Number(typeof query.t === "string" ? query.t : NaN);
  const meeting = await loadMeetingDetail(forCompany(ctx.companyId), ctx, id);
  if (!meeting) notFound();
  // Summary pending or stuck (the process may have stopped halfway): resume it, without waiting.
  if (meeting.summaryState === "PENDING" || meeting.summaryState === "GENERATING") {
    scheduleResume(ctx.companyId);
  }
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: ctx.companyTimeZone }).format(
    new Date(),
  );
  return (
    <ClientMessages
      namespaces={[
        "Meeting",
        "SummaryChanges",
        "Agenda.status",
        "Shell.notifications.reasons",
        "Shell.instructions",
        "Shell.nav",
        "Shell.zone",
        "Toasts",
      ]}
    >
      <MeetingView
        meeting={{
          ...meeting,
          startAt: meeting.startAt?.toISOString() ?? null,
          endAt: meeting.endAt?.toISOString() ?? null,
        }}
        today={today}
        timeZone={ctx.companyTimeZone}
        selfId={ctx.memberId}
        selfName={ctx.name}
        selfEmail={ctx.email}
        initialAt={Number.isFinite(at) && at >= 0 ? at : null}
      />
    </ClientMessages>
  );
}

export default function MeetingPage({ params, searchParams }: Props) {
  return (
    <Suspense>
      <Content params={params} searchParams={searchParams} />
    </Suspense>
  );
}
