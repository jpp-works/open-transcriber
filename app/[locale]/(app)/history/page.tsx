import type { Metadata } from "next";
import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { HistoryView, type HistoryParams } from "@/components/history/history-view";
import { ClientMessages } from "@/i18n/client-messages";
import { ctxCan } from "@/server/auth/context";
import { requireMember } from "@/server/auth/guards";
import { forCompany } from "@/server/data/db";
import { loadHistory, searchHistory, type HistoryFilters } from "@/server/data/history";

// History: the meetings this person may see, with filters and word search. Filters live in the URL
// (?q=, projeto=code|sem, periodo=7|30|tudo, de=todas|minhas|partilhadas); the default is the last
// 7 days.

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Shell.nav");
  return { title: t("history") };
}

type Props = PageProps<"/[locale]/history">;

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

async function Content({ searchParams }: { searchParams: Props["searchParams"] }) {
  const [ctx, raw] = await Promise.all([requireMember(), searchParams]);
  const db = forCompany(ctx.companyId);
  const params: HistoryParams = {
    q: one(raw.q).trim().slice(0, 100),
    project: one(raw.projeto),
    period: one(raw.periodo) === "30" ? "30" : one(raw.periodo) === "tudo" ? "tudo" : "7",
    whose:
      one(raw.de) === "minhas" ? "minhas" : one(raw.de) === "partilhadas" ? "partilhadas" : "todas",
  };
  const projects = await db.project.findMany({
    select: { id: true, code: true, name: true },
    orderBy: { code: "asc" },
  });
  const project =
    params.project === "sem"
      ? "none"
      : (projects.find((p) => p.code === params.project)?.id ?? null);
  const filters: HistoryFilters = {
    project,
    days: params.period === "tudo" ? null : Number(params.period),
    whose: params.whose === "minhas" ? "mine" : params.whose === "partilhadas" ? "shared" : "all",
  };
  const now = new Date();
  const [meetings, results] = await Promise.all([
    params.q ? Promise.resolve([]) : loadHistory(db, ctx, filters, now),
    params.q ? searchHistory(db, ctx, filters, params.q, now) : Promise.resolve(null),
  ]);
  return (
    <HistoryView
      params={params}
      projects={projects}
      meetings={meetings}
      results={results}
      timeZone={ctx.companyTimeZone}
      today={new Intl.DateTimeFormat("en-CA", { timeZone: ctx.companyTimeZone }).format(now)}
      now={now.toISOString()}
      contextProjectId={
        project && project !== "none" && ctxCan(ctx, "project.context", { projectId: project })
          ? project
          : null
      }
    />
  );
}

export default function HistoryPage({ searchParams }: Props) {
  return (
    <ClientMessages
      namespaces={["History", "Shell.notifications.reasons", "Shell.zone", "ProjectContext"]}
    >
      <Suspense>
        <Content searchParams={searchParams} />
      </Suspense>
    </ClientMessages>
  );
}
