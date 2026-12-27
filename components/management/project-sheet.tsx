"use client";

import { useState, useTransition } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { FormError, SubmitButton } from "@/components/auth/auth-card";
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
import { projectSchema, type ProjectInput } from "@/lib/schemas/projects";
import {
  createProjectAction,
  updateProjectAction,
  type ProjectError,
} from "@/server/actions/projects";
import type { ProjectRow } from "@/server/data/management";

// New project (suggested code, name and client) and Edit project, in the same panel.

export function ProjectSheet({
  open,
  project,
  suggestedCode,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  /** null: new project. */
  project: ProjectRow | null;
  suggestedCode: string;
  onOpenChange: (open: boolean) => void;
  onCreated: (id: string) => void;
}) {
  const t = useTranslations("Management.projects.form");
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent closeLabel={t("close")}>
        <SheetHeader>
          <SheetTitle>{project ? t("editTitle") : t("newTitle")}</SheetTitle>
        </SheetHeader>
        <ProjectForm
          project={project}
          suggestedCode={suggestedCode}
          onDone={(id) => {
            onOpenChange(false);
            if (!project) onCreated(id);
          }}
        />
      </SheetContent>
    </Sheet>
  );
}

function ProjectForm({
  project,
  suggestedCode,
  onDone,
}: {
  project: ProjectRow | null;
  suggestedCode: string;
  onDone: (id: string) => void;
}) {
  const t = useTranslations("Management.projects");
  const router = useRouter();
  const [serverError, setServerError] = useState<ProjectError | null>(null);
  const [pending, startTransition] = useTransition();
  const form = useForm<ProjectInput>({
    resolver: zodResolver(projectSchema),
    defaultValues: {
      code: project?.code ?? suggestedCode,
      name: project?.name ?? "",
      client: project?.client ?? "",
    },
  });
  const { errors } = form.formState;

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      setServerError(null);
      const result = await (
        project ? updateProjectAction({ ...values, id: project.id }) : createProjectAction(values)
      ).catch(() => ({ ok: false as const, error: "generic" as const }));
      if (!result.ok) {
        setServerError(result.error);
        if (result.error === "codeTaken") form.setFocus("code");
        return;
      }
      showToast("success", project ? t("toasts.updated") : t("toasts.created"));
      onDone(result.id);
      router.refresh();
    }),
  );

  const field = (name: keyof ProjectInput, label: string, hint?: string) => {
    const message = errors[name]?.message;
    return (
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`project-${name}`}>{label}</Label>
        <Input
          id={`project-${name}`}
          autoComplete="off"
          aria-invalid={Boolean(message)}
          className={name === "code" ? "font-mono" : undefined}
          {...form.register(name)}
        />
        {message ? (
          <span className="text-xs text-destructive">
            {t(`errors.${message}` as "errors.generic")}
          </span>
        ) : (
          hint && <span className="text-xs text-muted-foreground">{hint}</span>
        )}
      </div>
    );
  };

  return (
    <>
      <SheetBody>
        <form id="project-form" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          {field("code", t("form.code"))}
          {field("name", t("form.name"))}
          {field("client", t("form.client"), t("form.clientHint"))}
          {serverError && <FormError>{t(`errors.${serverError}`)}</FormError>}
        </form>
      </SheetBody>
      <SheetFooter>
        <SheetClose asChild>
          <Button type="button" variant="ghost" className="h-10 px-3.5">
            {t("form.cancel")}
          </Button>
        </SheetClose>
        <SubmitButton
          form="project-form"
          pending={pending}
          pendingLabel={t("form.saving")}
          className="h-10 w-auto px-4.5"
        >
          {project ? t("form.save") : t("form.create")}
        </SubmitButton>
      </SheetFooter>
    </>
  );
}
