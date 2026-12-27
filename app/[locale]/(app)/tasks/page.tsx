import type { Metadata } from "next";
import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { TaskBoard, type BoardParams } from "@/components/tasks/task-board";
import { ClientMessages } from "@/i18n/client-messages";
import { requireMember } from "@/server/auth/guards";
import { forCompany } from "@/server/data/db";
import { loadTaskBoard, loadTaskOptions, taskViews, type TaskView } from "@/server/data/tasks";

// Tasks: the board in columns. View and filters live in the URL (?vista=minhas|atribuidas|equipa,
// q=, projeto=code|sem, pessoa=id).

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Shell.nav");
  return { title: t("tasks") };
}

type Props = PageProps<"/[locale]/tasks">;

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
const VIEWS: Record<string, TaskView> = { minhas: "mine", atribuidas: "byMe", equipa: "team" };

async function Content({ searchParams }: { searchParams: Props["searchParams"] }) {
  const [ctx, raw] = await Promise.all([requireMember(), searchParams]);
  const db = forCompany(ctx.companyId);
  const views = taskViews(ctx);
  const requested = VIEWS[one(raw.vista)] ?? "mine";
  const params: BoardParams = {
    view: views.includes(requested) ? requested : "mine",
    q: one(raw.q).trim().slice(0, 100),
    project: one(raw.projeto),
    person: one(raw.pessoa),
  };
  const options = await loadTaskOptions(db, ctx);
  const project =
    params.project === "sem"
      ? "none"
      : (options.projects.find((p) => p.code === params.project)?.id ?? null);
  const tasks = await loadTaskBoard(db, ctx, {
    view: params.view,
    q: params.q,
    project,
    person: params.person || null,
  });
  const now = new Date();
  return (
    <TaskBoard
      tasks={tasks}
      params={params}
      views={views}
      options={options}
      selfId={ctx.memberId}
      selfName={ctx.name}
      role={ctx.role}
      today={new Intl.DateTimeFormat("en-CA", { timeZone: ctx.companyTimeZone }).format(now)}
      timeZone={ctx.companyTimeZone}
    />
  );
}

export default function TasksPage({ searchParams }: Props) {
  return (
    <ClientMessages namespaces={["Tasks", "Toasts", "Shell.zone"]}>
      <Suspense>
        <Content searchParams={searchParams} />
      </Suspense>
    </ClientMessages>
  );
}
