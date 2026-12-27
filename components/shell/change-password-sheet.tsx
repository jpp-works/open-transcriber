"use client";

import { useState, useTransition } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm, useWatch } from "react-hook-form";
import { FormError, SubmitButton } from "@/components/auth/auth-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetBody,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  changePasswordSchema,
  PASSWORD_MIN_LENGTH,
  type ChangePasswordInput,
} from "@/lib/schemas/auth";
import { cn } from "@/lib/utils";
import { changePasswordAction } from "@/server/actions/auth";
import { showToast } from "./toaster";

const EMPTY: ChangePasswordInput = { current: "", password: "", confirm: "" };

// Change password: side panel from the profile menu, with the current password, the new one and its
// confirmation, and the first-access rules. Sessions on other computers end. On close, focus
// returns to the avatar (`returnFocus`).
export function ChangePasswordSheet({
  open,
  onOpenChange,
  returnFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnFocus: () => void;
}) {
  const t = useTranslations("Shell.changePassword");
  const auth = useTranslations("Auth");
  const toasts = useTranslations("Toasts");
  const [serverError, setServerError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const form = useForm<ChangePasswordInput>({
    resolver: zodResolver(changePasswordSchema),
    defaultValues: EMPTY,
  });
  const { errors } = form.formState;
  const [password, confirm] = useWatch({ control: form.control, name: ["password", "confirm"] });

  const setOpen = (next: boolean) => {
    if (!next) {
      form.reset(EMPTY);
      setServerError(null);
    }
    onOpenChange(next);
  };

  const onSubmit = form.handleSubmit((values) => {
    setServerError(null);
    startTransition(async () => {
      const result = await changePasswordAction(values).catch(() => ({
        ok: false as const,
        error: "generic",
      }));
      if (!result.ok) {
        setServerError(result.error);
        if (result.error === "currentPasswordWrong") form.setFocus("current");
        return;
      }
      setOpen(false);
      showToast("success", toasts("passwordChanged.title"), toasts("passwordChanged.description"));
    });
  });

  const rules = [
    { ok: password.length >= PASSWORD_MIN_LENGTH, label: t("ruleLength") },
    { ok: password.length > 0 && password === confirm, label: t("ruleMatch") },
  ];
  const fieldError = (name: keyof ChangePasswordInput) => {
    const message = errors[name]?.message;
    return message ? auth(`errors.${message}` as "errors.generic") : null;
  };

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetContent
        closeLabel={t("close")}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus();
        }}
      >
        <SheetHeader>
          <SheetTitle>{t("title")}</SheetTitle>
          <SheetDescription>{t("description")}</SheetDescription>
        </SheetHeader>

        <SheetBody>
          <form id="change-password" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
            <Field
              id="cp-current"
              label={t("current")}
              autoComplete="current-password"
              error={fieldError("current")}
              {...form.register("current")}
            />
            <Field
              id="cp-new"
              label={t("password")}
              autoComplete="new-password"
              error={fieldError("password")}
              describedBy="cp-rules"
              {...form.register("password")}
            />
            <Field
              id="cp-confirm"
              label={t("confirm")}
              autoComplete="new-password"
              error={fieldError("confirm")}
              describedBy="cp-rules"
              {...form.register("confirm")}
            />

            <ul id="cp-rules" className="flex flex-col gap-1.5 text-xs">
              {rules.map((rule) => (
                <li
                  key={rule.label}
                  className={cn(
                    "flex items-center gap-2 transition-colors duration-(--duration-fast)",
                    rule.ok ? "text-success" : "text-muted-foreground",
                  )}
                >
                  <span aria-hidden className="size-1.5 rounded-full bg-current" />
                  {rule.label}
                  <span className="sr-only">
                    ({rule.ok ? auth("newPassword.ruleMet") : auth("newPassword.ruleNotMet")})
                  </span>
                </li>
              ))}
            </ul>

            {serverError && (
              <FormError>
                {serverError === "currentPasswordWrong"
                  ? t("currentWrong")
                  : auth(`errors.${serverError}` as "errors.generic")}
              </FormError>
            )}
          </form>
        </SheetBody>

        <SheetFooter>
          <SheetClose asChild>
            <Button type="button" variant="ghost" className="h-10 px-3.5">
              {t("cancel")}
            </Button>
          </SheetClose>
          <SubmitButton
            form="change-password"
            pending={pending}
            pendingLabel={t("saving")}
            className="h-10 w-auto px-4.5"
          >
            {t("save")}
          </SubmitButton>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

function Field({
  id,
  label,
  error,
  describedBy,
  ...props
}: React.ComponentProps<typeof Input> & {
  id: string;
  label: string;
  error: string | null;
  describedBy?: string;
}) {
  const errorId = `${id}-error`;
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="password"
        aria-invalid={!!error}
        aria-describedby={
          [error ? errorId : null, describedBy].filter(Boolean).join(" ") || undefined
        }
        {...props}
      />
      {error && (
        <span id={errorId} className="text-xs text-destructive">
          {error}
        </span>
      )}
    </div>
  );
}
