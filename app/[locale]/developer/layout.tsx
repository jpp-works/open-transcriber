import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { DeveloperTopBar } from "@/components/shell/developer-top-bar";
import { TopBarSkeleton } from "@/components/shell/top-bar-skeleton";
import { ClientMessages, SHELL_CLIENT_MESSAGES } from "@/i18n/client-messages";

// Platform panel (developer): a simplified bar and the content.
export default async function DeveloperLayout({ children }: LayoutProps<"/[locale]/developer">) {
  const app = await getTranslations("App");
  return (
    <ClientMessages namespaces={SHELL_CLIENT_MESSAGES}>
      <div className="min-h-screen bg-background">
        <Suspense fallback={<TopBarSkeleton appName={app("name")} />}>
          <DeveloperTopBar />
        </Suspense>
        <main className="mx-auto flex w-full max-w-[1120px] flex-col gap-6 px-(--page-margin) py-8">
          {children}
        </main>
      </div>
    </ClientMessages>
  );
}
