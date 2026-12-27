"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useLocale, useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { SubmitButton } from "@/components/auth/auth-card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { demoRequestSchema, type DemoRequestInput } from "@/lib/schemas/demo-request";
import { requestDemoAction } from "@/server/actions/demo-request";

// Request a demo: three required fields, one hidden field for robots and, at the end, the success
// message in place of the form.

type Field = "name" | "email" | "company";
/** The same maximums as the schema (lib/schemas/demo-request.ts). */
const MAX_LENGTH: Record<Field, number> = { name: 100, email: 254, company: 150 };
const FIELDS: { name: Field; type: string; autoComplete: string }[] = [
  { name: "name", type: "text", autoComplete: "name" },
  { name: "email", type: "email", autoComplete: "email" },
  { name: "company", type: "text", autoComplete: "organization" },
];

export function DemoRequestForm() {
  const t = useTranslations("Landing.form");
  const locale = useLocale();
  const [sent, setSent] = useState(false);
  const [serverError, setServerError] = useState<"generic" | "tooMany" | null>(null);
  const [pending, startTransition] = useTransition();
  const successRef = useRef<HTMLParagraphElement>(null);
  const form = useForm<DemoRequestInput>({
    resolver: zodResolver(demoRequestSchema),
    defaultValues: { name: "", email: "", company: "", extra: "" },
  });
  const { errors } = form.formState;

  // Anyone using a screen reader or the keyboard lands on the success message.
  useEffect(() => {
    if (sent) successRef.current?.focus();
  }, [sent]);

  const onSubmit = form.handleSubmit((values) => {
    setServerError(null);
    startTransition(async () => {
      const result = await requestDemoAction(locale, values);
      if (result.ok) setSent(true);
      else setServerError(result.error === "tooMany" ? "tooMany" : "generic");
    });
  });

  if (sent) {
    return (
      <p
        ref={successRef}
        tabIndex={-1}
        role="status"
        className="rounded-md bg-secondary px-4 py-3 text-sm text-foreground outline-none"
      >
        {t("success")}
      </p>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      {FIELDS.map((field) => {
        const id = `demo-${field.name}`;
        const error = errors[field.name]?.message;
        return (
          <div key={field.name} className="flex flex-col gap-1.5">
            <Label htmlFor={id}>{t(field.name)}</Label>
            <Input
              id={id}
              type={field.type}
              autoComplete={field.autoComplete}
              maxLength={MAX_LENGTH[field.name]}
              aria-invalid={!!error}
              aria-describedby={error ? `${id}-error` : undefined}
              className="h-10"
              {...form.register(field.name)}
            />
            {error && (
              <span id={`${id}-error`} className="text-xs text-destructive">
                {t(`errors.${error}` as "errors.required")}
              </span>
            )}
          </div>
        );
      })}
      {/* For robots: off screen, out of the keyboard order and hidden from screen readers, with
          a name browsers do not autofill. Whoever fills it gets "success" and nothing is sent. */}
      <div aria-hidden className="absolute -left-[10000px] h-px w-px overflow-hidden">
        <label htmlFor="demo-extra">{t("hidden")}</label>
        <input
          id="demo-extra"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          {...form.register("extra")}
        />
      </div>

      <div aria-live="polite">
        {serverError && (
          <p role="alert" className="text-sm text-destructive">
            {t(`errors.${serverError}`)}
          </p>
        )}
      </div>

      <SubmitButton pending={pending} pendingLabel={t("submitting")}>
        {t("submit")}
      </SubmitButton>
      <p className="text-center text-xs text-muted-foreground">{t("privacy")}</p>
    </form>
  );
}
