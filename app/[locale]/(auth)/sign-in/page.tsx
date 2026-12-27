import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Play } from "lucide-react";
import { SignInForm } from "@/components/auth/sign-in-form";
import { LocaleSwitcher } from "@/components/common/locale-switcher";
import { Link } from "@/i18n/navigation";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Auth.signIn");
  return { title: t("title") };
}

export default async function SignInPage() {
  const t = await getTranslations("Auth.signIn");
  return (
    <>
      {/* PT/EN switcher in the corner; the root page has already chosen from the browser
          language. */}
      <LocaleSwitcher className="absolute top-6 right-6" />
      <SignInForm />
      {/* Outside the card: the demo is not the sign-in. */}
      <div className="-mt-2 flex flex-col items-center gap-2 text-center">
        <span className="text-sm text-muted-foreground">{t("demoQuestion")}</span>
        <Link
          href="/demo"
          prefetch={false}
          className="inline-flex h-10 items-center gap-2 rounded-full border bg-card px-4 text-sm font-medium outline-none transition-colors duration-(--duration-fast) hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/30"
        >
          <Play aria-hidden className="size-4" strokeWidth={1.5} />
          {t("demo")}
        </Link>
        <span className="text-xs text-muted-foreground">{t("demoNote")}</span>
      </div>
    </>
  );
}
