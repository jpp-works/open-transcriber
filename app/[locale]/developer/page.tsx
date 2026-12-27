import { Suspense } from "react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { CompaniesTable } from "@/components/developer/companies-table";
import { DeveloperSkeleton } from "@/components/developer/developer-skeleton";
import { NewCompanyButton } from "@/components/developer/new-company";
import { ClientMessages } from "@/i18n/client-messages";
import { requireDeveloper } from "@/server/auth/guards";
import { loadCompanies } from "@/server/data/companies";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Developer");
  return { title: t("title") };
}

// Developer panel: companies only, never meetings, transcripts or summaries.
async function Companies() {
  await requireDeveloper();
  const [companies, t] = await Promise.all([loadCompanies(), getTranslations("Developer")]);
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">{t("title")}</h1>
          <p className="text-muted-foreground">{t("subtitle")}</p>
        </div>
        <NewCompanyButton />
      </div>
      <CompaniesTable companies={companies} now={new Date()} />
    </>
  );
}

export default function DeveloperPage() {
  return (
    <ClientMessages namespaces={["Developer"]}>
      <Suspense fallback={<DeveloperSkeleton />}>
        <Companies />
      </Suspense>
    </ClientMessages>
  );
}
