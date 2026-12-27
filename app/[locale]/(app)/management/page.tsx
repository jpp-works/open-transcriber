import { Suspense } from "react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import {
  ManagementTabs,
  resolveManagementTab,
  type ManagementTab,
} from "@/components/management/management-tabs";
import { ProjectsTab } from "@/components/management/projects-tab";
import { UsersTab } from "@/components/management/users-tab";
import { AssistantTab } from "@/components/management/assistant-tab";
import { RulesTab } from "@/components/management/rules-tab";
import { SettingsTab } from "@/components/management/settings-tab";
import { IntegrationsCards } from "@/components/management/integrations-cards";
import { availableProviders } from "@/server/calendars/providers";
import { loadSettings } from "@/server/meetings/settings";
import { Skeleton } from "@/components/ui/skeleton";
import { ClientMessages } from "@/i18n/client-messages";
import { todayInLisbon } from "@/lib/dates";
import { logoUrl } from "@/lib/logo";
import { nextProjectCode } from "@/lib/schemas/projects";
import type { MemberCtx } from "@/server/auth/context";
import { requireMember } from "@/server/auth/guards";
import { forCompany, prisma } from "@/server/data/db";
import { loadMembers, loadProjects, loadSharingRules } from "@/server/data/management";
import { ZoneKicker } from "@/components/common/zone-kicker";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Shell.nav");
  return { title: t("management") };
}

type Props = PageProps<"/[locale]/management">;

// Admin area, for admins only: Users · Projects · Auto-sharing · Assistant and integrations ·
// Settings. The tab comes from the URL (?separador=projetos).
async function Management({ searchParams }: { searchParams: Props["searchParams"] }) {
  const ctx = await requireMember("management.access");
  const { separador, projeto } = await searchParams;
  const tab: ManagementTab = resolveManagementTab(separador);
  const t = await getTranslations("Management");

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <ZoneKicker zone="management" />
          <h1 className="text-display">{t("title")}</h1>
          <p className="text-muted-foreground">{t("subtitle")}</p>
        </div>
        <ManagementTabs active={tab} />
      </div>
      {/* Switching tabs: cross-fade. */}
      <div key={tab} className="animate-in duration-(--duration-base) ease-out fade-in-0">
        {tab === "users" ? (
          <Users ctx={ctx} />
        ) : tab === "projects" ? (
          <Projects ctx={ctx} projectId={typeof projeto === "string" ? projeto : null} />
        ) : tab === "rules" ? (
          <Rules ctx={ctx} />
        ) : tab === "assistant" ? (
          <Assistant ctx={ctx} />
        ) : (
          <Settings ctx={ctx} />
        )}
      </div>
    </>
  );
}

async function Users({ ctx }: { ctx: MemberCtx }) {
  const db = forCompany(ctx.companyId);
  const [members, projects] = await Promise.all([loadMembers(db), loadProjects(db)]);
  return <UsersTab members={members} projects={projects} selfId={ctx.memberId} />;
}

async function Projects({ ctx, projectId }: { ctx: MemberCtx; projectId: string | null }) {
  const db = forCompany(ctx.companyId);
  const [projects, members] = await Promise.all([loadProjects(db), loadMembers(db)]);
  return (
    <ProjectsTab
      projects={projects}
      people={members.filter((m) => m.status !== "INACTIVE")}
      selectedId={projectId}
      timeZone={ctx.companyTimeZone}
      suggestedCode={nextProjectCode(
        projects.map((p) => p.code),
        Number(todayInLisbon().slice(0, 4)),
      )}
    />
  );
}

async function Rules({ ctx }: { ctx: MemberCtx }) {
  const db = forCompany(ctx.companyId);
  const [rules, projects, members] = await Promise.all([
    loadSharingRules(db),
    db.project.findMany({ select: { id: true, name: true }, orderBy: { createdAt: "asc" } }),
    db.member.findMany({
      where: { status: { not: "INACTIVE" } },
      select: { id: true, access: true, user: { select: { name: true } } },
      orderBy: { user: { name: "asc" } },
    }),
  ]);
  return (
    <RulesTab
      rules={rules}
      projects={projects}
      people={members.map((m) => ({ id: m.id, name: m.user.name, access: m.access }))}
    />
  );
}

async function Assistant({ ctx }: { ctx: MemberCtx }) {
  // The session's company (Company does not go through the scoped client).
  const db = forCompany(ctx.companyId);
  const [settings, people, botAccount] = await Promise.all([
    loadSettings(prisma, ctx.companyId),
    db.calendarConnection.groupBy({
      by: ["platform"],
      where: { memberId: { not: null }, status: { not: "DISCONNECTED" } },
      _count: { _all: true },
    }),
    db.calendarConnection.findFirst({
      where: { memberId: null, status: { not: "DISCONNECTED" } },
      select: { platform: true, email: true },
      orderBy: { createdAt: "desc" },
    }),
  ]);
  const available = availableProviders(process.env, ctx.isDemo);
  const providers = (["MICROSOFT", "GOOGLE"] as const).map((platform) => ({
    platform,
    available: available[platform],
    enabled: platform === "GOOGLE" ? settings.calendars.google : settings.calendars.microsoft,
    people: people.find((p) => p.platform === platform)?._count._all ?? 0,
  }));
  return (
    <AssistantTab
      bot={{
        botName: settings.botName,
        joinMessage: settings.joinMessage,
        waitingRoomMinutes: settings.waitingRoomMinutes as 5 | 10 | 15,
        autoJoin: settings.autoJoin,
      }}
      summary={{
        instructions: settings.summaryInstructions ?? "",
        includeDecisions: settings.include.decisions,
        includeTasks: settings.include.tasks,
        includeOpenPoints: settings.include.openPoints,
        language: settings.summaryLanguage ?? "same",
      }}
      aside={<IntegrationsCards providers={providers} botAccount={botAccount} />}
    />
  );
}

async function Settings({ ctx }: { ctx: MemberCtx }) {
  const company = await forCompany(ctx.companyId).company.findFirstOrThrow({
    select: { name: true, showLogo: true, logoKey: true, defaultLocale: true, timeZone: true },
  });
  return (
    <SettingsTab
      initial={{
        companyName: company.name,
        showLogo: company.showLogo,
        defaultLocale: company.defaultLocale === "en" ? "en" : "pt",
        timeZone: company.timeZone,
      }}
      logoUrl={logoUrl(company.logoKey)}
    />
  );
}

function ManagementSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-hidden>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <Skeleton className="mb-1.5 h-[26px] w-20 rounded-full" />
          <Skeleton className="h-[38px] w-40 rounded-sm" />
          <Skeleton className="h-5 w-96 max-w-full rounded-sm" />
        </div>
        <Skeleton className="h-[42px] w-[220px] max-w-full rounded-full" />
      </div>
      <Skeleton className="h-96 w-full rounded-lg" />
    </div>
  );
}

export default function ManagementPage({ searchParams }: Props) {
  return (
    <ClientMessages namespaces={["Management", "Toasts", "ProjectContext"]}>
      <Suspense fallback={<ManagementSkeleton />}>
        <Management searchParams={searchParams} />
      </Suspense>
    </ClientMessages>
  );
}
