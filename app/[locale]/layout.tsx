import { Suspense } from "react";
import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { LastScreenTracker } from "@/components/shell/last-screen";
import { NavigationProgress } from "@/components/shell/navigation-progress";
import { Toaster } from "@/components/shell/toaster";
import {
  ClientMessages,
  COMMON_CLIENT_MESSAGES,
  FLASH_CLIENT_MESSAGES,
} from "@/i18n/client-messages";
import { routing } from "@/i18n/routing";
import { intlLocale } from "@/lib/format/locale";
import "../globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });
const mono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-jetbrains-mono",
});

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("App");
  return { title: t("name") };
}

export default async function LocaleLayout({ children, params }: LayoutProps<"/[locale]">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();

  return (
    <html lang={intlLocale[locale]} suppressHydrationWarning>
      <body className={`${inter.variable} ${mono.variable}`}>
        <ClientMessages namespaces={[...COMMON_CLIENT_MESSAGES, ...FLASH_CLIENT_MESSAGES]}>
          {/* useSearchParams: outside the static page, waiting for the browser. */}
          <Suspense fallback={null}>
            <NavigationProgress />
            {/* Remembers the screen a meeting was opened from (the meeting's "back" link). */}
            <LastScreenTracker />
          </Suspense>
          {children}
          <Toaster />
        </ClientMessages>
      </body>
    </html>
  );
}
