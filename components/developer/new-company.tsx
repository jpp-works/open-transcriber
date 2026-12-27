"use client";

import { useState, useTransition } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { Controller, useForm } from "react-hook-form";
import { FormError, SubmitButton } from "@/components/auth/auth-card";
import { SegmentedControl } from "@/components/common/segmented-control";
import { showToast } from "@/components/shell/toaster";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetBody,
  SheetClose,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useRouter } from "@/i18n/navigation";
import { routing, type AppLocale } from "@/i18n/routing";
import { newCompanySchema, type NewCompany } from "@/lib/schemas/companies";
import { createCompanyAction } from "@/server/actions/companies";

// New company: name, currency (EUR only) and the first admin, who gets an email with a temporary
// password. Same Zod schema in the browser and on the server.

const EMPTY: NewCompany = { companyName: "", defaultLocale: "pt", adminName: "", adminEmail: "" };

export function NewCompanyButton() {
  const t = useTranslations("Developer");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const form = useForm<NewCompany>({
    resolver: zodResolver(newCompanySchema),
    defaultValues: EMPTY,
  });
  const { errors } = form.formState;
  const message = (code: string | undefined) =>
    code ? t(`create.errors.${code}` as "create.errors.generic") : null;

  const onSubmit = form.handleSubmit((values) => {
    setServerError(null);
    startTransition(async () => {
      const result = await createCompanyAction(values).catch(() => null);
      if (!result) return setServerError("generic");
      if (!result.ok) return setServerError(result.error);
      setOpen(false);
      form.reset(EMPTY);
      showToast(
        "success",
        t("create.created.title"),
        t("create.created.description", { name: values.adminName.trim() }),
      );
      router.refresh();
    });
  });

  const field = (
    name: keyof NewCompany,
    id: string,
    label: string,
    extra: React.ComponentProps<typeof Input> = {},
  ) => (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        autoComplete="off"
        aria-invalid={Boolean(errors[name])}
        {...extra}
        {...form.register(name)}
      />
      {message(errors[name]?.message) && (
        <span className="text-xs text-destructive">{message(errors[name]?.message)}</span>
      )}
    </div>
  );

  return (
    <>
      <Button type="button" className="h-10 gap-1.5 px-4" onClick={() => setOpen(true)}>
        <Plus aria-hidden className="size-4" strokeWidth={1.5} />
        {t("newCompany")}
      </Button>
      <Sheet
        open={open}
        onOpenChange={(next) => {
          if (!next) setServerError(null);
          setOpen(next);
        }}
      >
        <SheetContent closeLabel={t("create.close")}>
          <SheetHeader>
            <SheetTitle>{t("create.title")}</SheetTitle>
          </SheetHeader>
          <SheetBody>
            <form id="company-form" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
              {field("companyName", "company-name", t("create.companyName"), {
                placeholder: t("create.companyPlaceholder"),
              })}
              <div className="flex flex-col gap-1.5">
                <span id="company-language" className="text-sm font-medium">
                  {t("create.language")}
                </span>
                <Controller
                  control={form.control}
                  name="defaultLocale"
                  render={({ field: { value, onChange } }) => (
                    <SegmentedControl<AppLocale>
                      label={t("create.language")}
                      value={value}
                      options={routing.locales.map((l) => ({ value: l, label: l.toUpperCase() }))}
                      onChange={onChange}
                      className="self-start"
                    />
                  )}
                />
                <span className="text-xs text-muted-foreground">{t("create.languageNote")}</span>
              </div>
              <div className="flex flex-col gap-3 border-t pt-4">
                <div>
                  <div className="font-semibold">{t("create.firstAdmin")}</div>
                  <div className="text-sm text-muted-foreground">{t("create.firstAdminHelp")}</div>
                </div>
                {field("adminName", "admin-name", t("create.adminName"))}
                {field("adminEmail", "admin-email", t("create.adminEmail"), { type: "email" })}
              </div>
              {serverError && <FormError>{message(serverError)}</FormError>}
            </form>
          </SheetBody>
          <SheetFooter>
            <SheetClose asChild>
              <Button type="button" variant="ghost" className="h-10 px-3.5">
                {t("create.cancel")}
              </Button>
            </SheetClose>
            <SubmitButton
              form="company-form"
              pending={pending}
              pendingLabel={t("create.creating")}
              className="h-10 w-auto px-4.5"
            >
              {t("create.submit")}
            </SubmitButton>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </>
  );
}
