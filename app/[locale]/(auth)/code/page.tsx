import { Suspense } from "react";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { getLocale, getTranslations } from "next-intl/server";
import { AuthCardSkeleton } from "@/components/auth/auth-card-skeleton";
import { CodeForm } from "@/components/auth/code-form";
import { redirect } from "@/i18n/navigation";
import { CODE_HINT_COOKIE } from "@/server/auth/code-hint";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Auth.code");
  return { title: t("title") };
}

/**
 * Only makes sense in the middle of a sign-in; without one (or after 10 minutes), goes back to
 * sign-in.
 */
async function CodeStep() {
  const hint = (await cookies()).get(CODE_HINT_COOKIE)?.value;
  if (!hint) redirect({ href: "/sign-in", locale: await getLocale() });
  return <CodeForm emailHint={hint!} />;
}

export default function CodePage() {
  return (
    <Suspense fallback={<AuthCardSkeleton />}>
      <CodeStep />
    </Suspense>
  );
}
