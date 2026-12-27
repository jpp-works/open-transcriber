import { Suspense } from "react";
import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { AuthCardSkeleton } from "@/components/auth/auth-card-skeleton";
import { PasswordForm } from "@/components/auth/password-form";
import { redirect } from "@/i18n/navigation";
import { landingFor } from "@/server/auth/landing";
import { getCtx } from "@/server/auth/session";
import { mustChangeBecauseShort } from "@/server/auth/short-password";
import { prisma } from "@/server/data/db";
import { setFirstPasswordAction } from "@/server/actions/auth";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Auth.newPassword");
  return { title: t("title") };
}

/**
 * First access: for anyone who signed in with the temporary password, or with a password shorter
 * than the current rule.
 */
async function FirstPasswordStep() {
  const [ctx, locale, t] = await Promise.all([
    getCtx(),
    getLocale(),
    getTranslations("Auth.newPassword"),
  ]);
  if (!ctx) redirect({ href: "/sign-in", locale });
  if (!ctx!.mustChangePassword) redirect({ href: landingFor(ctx!), locale });
  const short = await mustChangeBecauseShort(prisma, ctx!.userId);
  return (
    <PasswordForm
      title={t("title")}
      // Signed in with a password shorter than the rule (this is not the first access).
      description={t(short ? "descriptionShort" : "description")}
      action={setFirstPasswordAction}
      username={ctx!.email}
    />
  );
}

export default function FirstPasswordPage() {
  return (
    <Suspense fallback={<AuthCardSkeleton fields={2} />}>
      <FirstPasswordStep />
    </Suspense>
  );
}
