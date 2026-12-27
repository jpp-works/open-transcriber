import { Suspense } from "react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { AuthCard, AuthTitle } from "@/components/auth/auth-card";
import { AuthCardSkeleton } from "@/components/auth/auth-card-skeleton";
import { PasswordForm } from "@/components/auth/password-form";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { resetPasswordAction } from "@/server/actions/auth";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Auth.reset");
  return { title: t("title") };
}

/**
 * Reached from the link in the email: Better Auth validates the token and redirects with ?token=…
 * (valid) or ?error=INVALID_TOKEN (expired or already used).
 */
async function ResetStep({
  searchParams,
}: {
  searchParams: PageProps<"/[locale]/reset-password">["searchParams"];
}) {
  const [params, t] = await Promise.all([searchParams, getTranslations("Auth.reset")]);
  const token = typeof params.token === "string" ? params.token : null;

  if (!token || params.error) {
    return (
      <AuthCard>
        <div className="flex flex-col gap-1">
          <AuthTitle>{t("invalidTitle")}</AuthTitle>
          <p className="text-sm text-muted-foreground">{t("invalidDescription")}</p>
        </div>
        <Button asChild className="h-11 w-full text-sm">
          <Link href="/recover">{t("invalidCta")}</Link>
        </Button>
      </AuthCard>
    );
  }

  return (
    <PasswordForm
      title={t("title")}
      submitLabel={t("submit")}
      action={resetPasswordAction.bind(null, token)}
      success={{
        title: t("doneTitle"),
        description: t("doneDescription"),
        cta: { href: "/sign-in", label: t("doneCta") },
      }}
    />
  );
}

export default function ResetPasswordPage(props: PageProps<"/[locale]/reset-password">) {
  return (
    <Suspense fallback={<AuthCardSkeleton fields={2} />}>
      <ResetStep searchParams={props.searchParams} />
    </Suspense>
  );
}
