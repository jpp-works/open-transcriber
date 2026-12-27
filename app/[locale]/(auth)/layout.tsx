import { getTranslations } from "next-intl/server";
import { AppLogo } from "@/components/common/app-logo";
import { ClientMessages, COMMON_CLIENT_MESSAGES } from "@/i18n/client-messages";

// Sign-in screens: the app logo above a centred card.
export default async function AuthLayout({ children }: LayoutProps<"/[locale]">) {
  const t = await getTranslations("App");
  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center gap-8 bg-background px-4 pt-18 pb-12">
      <AppLogo name={t("name")} size="auth" />
      <ClientMessages namespaces={[...COMMON_CLIENT_MESSAGES, "Auth", "Demo"]}>
        {children}
      </ClientMessages>
    </div>
  );
}
