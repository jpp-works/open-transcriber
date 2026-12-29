import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/utils";

export const MANAGEMENT_TABS = ["users", "projects", "rules", "assistant", "settings"] as const;
export type ManagementTab = (typeof MANAGEMENT_TABS)[number];

/** The tab from the URL (?separador=projetos); Users by default. */
export function resolveManagementTab(value: unknown): ManagementTab {
  if (value === "projetos" || value === "projects") return "projects";
  if (value === "partilha" || value === "rules") return "rules";
  if (value === "assistente" || value === "assistant") return "assistant";
  if (value === "definicoes" || value === "settings") return "settings";
  return "users";
}

const PARAM: Record<ManagementTab, string> = {
  users: "utilizadores",
  projects: "projetos",
  rules: "partilha",
  assistant: "assistente",
  settings: "definicoes",
};

// Admin tabs: a group in secondary with the active one in card. They are links: each tab loads only
// its own data and has its own URL. On a phone they take as many lines as needed: none is hidden.
export async function ManagementTabs({ active }: { active: ManagementTab }) {
  const t = await getTranslations("Management");
  return (
    <nav
      aria-label={t("tabsLabel")}
      data-tour="management"
      className="inline-flex flex-wrap gap-1 rounded-full bg-secondary p-1 max-md:w-full max-md:rounded-lg"
    >
      {MANAGEMENT_TABS.map((tab) => (
        <Link
          key={tab}
          href={{ pathname: "/management", query: { separador: PARAM[tab] } }}
          aria-current={tab === active ? "page" : undefined}
          className={cn(
            "inline-flex h-[34px] items-center rounded-full px-3.5 text-sm max-md:h-10 max-md:px-2.5 outline-none transition-colors duration-(--duration-fast) focus-visible:ring-3 focus-visible:ring-ring/30",
            tab === active ? "bg-card font-semibold" : "font-medium hover:bg-card/60",
          )}
        >
          {t(`tabs.${tab}`)}
        </Link>
      ))}
    </nav>
  );
}
