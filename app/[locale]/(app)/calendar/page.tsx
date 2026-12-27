import type { Metadata } from "next";
import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { AssistantsArea } from "@/components/agenda/assistants-panel";
import { ClientMessages } from "@/i18n/client-messages";
import { requireMember } from "@/server/auth/guards";
import { forCompany } from "@/server/data/db";
import { WeekGrid, WeekToolbar } from "@/components/agenda/week-grid";
import { loadAgendaWeek, resolveWeek } from "@/server/data/agenda";
import { loadActiveMeetings } from "@/server/data/meetings";
import { loadProjectOptions, loadProjectSharing } from "@/server/data/projects";

// Calendar: the weekly grid (?semana=YYYY-MM-DD), sending the assistant by link and the "Active
// assistants" panel.

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Agenda");
  return { title: t("title") };
}

type Props = PageProps<"/[locale]/calendar">;

async function Content({ searchParams }: { searchParams: Props["searchParams"] }) {
  const [ctx, t, { semana }] = await Promise.all([
    requireMember(),
    getTranslations("Agenda"),
    searchParams,
  ]);
  const db = forCompany(ctx.companyId);
  const now = new Date();
  const monday = resolveWeek(semana, ctx.companyTimeZone, now);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: ctx.companyTimeZone }).format(now);
  const [meetings, items, present, managed] = await Promise.all([
    loadActiveMeetings(db, ctx),
    loadAgendaWeek(db, ctx, monday, now),
    loadProjectOptions(db, ctx, "present"),
    loadProjectOptions(db, ctx, "none"),
  ]);
  // Projects from the lists and from this week's meetings, which may not be in the lists.
  const projectIds = [...present.projects, ...managed.projects, ...items.map((i) => i.project)]
    .map((p) => p?.id)
    .filter((id) => id !== undefined);
  const sharing = await loadProjectSharing(db, ctx, [...new Set(projectIds)]);
  return (
    <>
      <AssistantsArea
        initial={meetings}
        projects={{ ...present, sharing }}
        title={t("title")}
        toolbar={<WeekToolbar monday={monday} today={today} />}
        grid={
          <WeekGrid
            items={items}
            monday={monday}
            today={today}
            timeZone={ctx.companyTimeZone}
            now={now.toISOString()}
            projects={{ present: { ...present, sharing }, managed: { ...managed, sharing } }}
          />
        }
      />
      {/* The sign-in tests check here which company the session belongs to. */}
      <p className="sr-only" data-testid="session-company">
        {ctx.companyName}
      </p>
    </>
  );
}

export default function AgendaPage({ searchParams }: Props) {
  return (
    <ClientMessages namespaces={["Agenda", "Shell.notifications.reasons", "Shell.zone"]}>
      <Suspense>
        <Content searchParams={searchParams} />
      </Suspense>
    </ClientMessages>
  );
}
