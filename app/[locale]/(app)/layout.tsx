import { Suspense } from "react";
import type { Viewport } from "next";
import { getTranslations } from "next-intl/server";
import { MemberTopBar } from "@/components/shell/member-top-bar";
import { TopBarSkeleton } from "@/components/shell/top-bar-skeleton";
import { ClientMessages, SHELL_CLIENT_MESSAGES } from "@/i18n/client-messages";

// On an iPhone the page goes to the edges of the screen; the bars keep clear of the rounded corners
// and of the home indicator (env(safe-area-inset-*)).
export const viewport: Viewport = { viewportFit: "cover" };

// Company area (user, PM, admin): the shared top bar and the screen of each tab. The bar and the
// content load in separate zones.
export default async function AppLayout({ children }: LayoutProps<"/[locale]">) {
  const app = await getTranslations("App");
  return (
    <ClientMessages namespaces={SHELL_CLIENT_MESSAGES}>
      <div className="min-h-screen bg-background">
        <Suspense fallback={<TopBarSkeleton appName={app("name")} tabs />}>
          <MemberTopBar />
        </Suspense>
        <main className="flex w-full flex-col gap-6 px-(--page-margin) py-8 max-md:gap-4 max-md:pt-5 max-md:pb-[calc(var(--tab-bar)+24px)]">
          {children}
        </main>
      </div>
    </ClientMessages>
  );
}
