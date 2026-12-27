import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { MemberTopBar } from "@/components/shell/member-top-bar";
import { TopBarSkeleton } from "@/components/shell/top-bar-skeleton";
import { ClientMessages, SHELL_CLIENT_MESSAGES } from "@/i18n/client-messages";

// Company area (user, PM, admin): the shared top bar and the screen of each tab. The bar and the
// content load in separate zones.
export default async function AppLayout({ children }: LayoutProps<"/[locale]">) {
  const app = await getTranslations("App");
  return (
    <ClientMessages namespaces={SHELL_CLIENT_MESSAGES}>
      <div className="min-h-screen bg-background">
        <Suspense fallback={<TopBarSkeleton appName={app("name")} />}>
          <MemberTopBar />
        </Suspense>
        <main className="flex w-full flex-col gap-6 px-8 py-8">{children}</main>
      </div>
    </ClientMessages>
  );
}
