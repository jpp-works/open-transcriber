"use client";

import { useState, useTransition } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { Controller, useForm, useWatch } from "react-hook-form";
import { FormError, SubmitButton } from "@/components/auth/auth-card";
import { showToast } from "@/components/shell/toaster";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetBody,
  SheetClose,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { useRouter } from "@/i18n/navigation";
import { memberSchema, type MemberInput } from "@/lib/schemas/members";
import { cn } from "@/lib/utils";
import { resendInviteAction, saveMemberAction, type MemberError } from "@/server/actions/members";
import type { MemberRow, ProjectRow } from "@/server/data/management";
import { MemberAliases } from "./member-aliases";

// User panel: create and edit. Deactivating asks for confirmation on save. Projects where the
// person is PM appear ticked and fixed: PMs are managed in the Projects tab.

const ACCESS = ["USER", "PM", "ADMIN"] as const;

export function MemberSheet({
  open,
  member,
  projects,
  selfId,
  aliases,
  onOpenChange,
}: {
  open: boolean;
  /** null: new user. */
  member: MemberRow | null;
  projects: ProjectRow[];
  selfId: string;
  /**
   * The linked names, from the current list (updated when one is removed without closing the
   * panel).
   */
  aliases: MemberRow["aliases"] | null;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("Management.users.sheet");
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent closeLabel={t("close")}>
        <SheetHeader>
          <SheetTitle>{member ? t("editTitle") : t("newTitle")}</SheetTitle>
        </SheetHeader>
        {/* Inside the panel: each opening starts with the values of the person being edited. */}
        <MemberForm
          member={member}
          projects={projects}
          selfId={selfId}
          aliases={aliases}
          onDone={() => onOpenChange(false)}
        />
      </SheetContent>
    </Sheet>
  );
}

function MemberForm({
  member,
  projects,
  selfId,
  aliases,
  onDone,
}: {
  member: MemberRow | null;
  projects: ProjectRow[];
  selfId: string;
  aliases: MemberRow["aliases"] | null;
  onDone: () => void;
}) {
  const t = useTranslations("Management");
  const router = useRouter();
  const [serverError, setServerError] = useState<MemberError | null>(null);
  const [confirmDeactivate, setConfirmDeactivate] = useState(false);
  const [pending, startTransition] = useTransition();
  const [resending, startResend] = useTransition();
  const form = useForm<MemberInput>({
    resolver: zodResolver(memberSchema),
    defaultValues: {
      name: member?.name ?? "",
      email: member?.email ?? "",
      jobTitle: member?.jobTitle ?? "",
      access: member?.access ?? "USER",
      projectIds: member?.memberProjectIds ?? [],
      active: member ? member.status !== "INACTIVE" : true,
    },
  });
  const { errors } = form.formState;
  const access = useWatch({ control: form.control, name: "access" });
  const pmProjects = new Set(member?.pmProjectIds ?? []);

  const save = (values: MemberInput) =>
    startTransition(async () => {
      setServerError(null);
      const result = await saveMemberAction({ ...values, id: member?.id }).catch(() => ({
        ok: false as const,
        error: "generic" as const,
      }));
      if (!result.ok) {
        setServerError(result.error);
        if (result.error === "emailTaken") form.setFocus("email");
        return;
      }
      if (member) showToast("success", t("users.toasts.updated"));
      else
        showToast(
          "success",
          t("users.toasts.invited.title"),
          t("users.toasts.invited.description"),
        );
      onDone();
      router.refresh();
    });

  const onSubmit = form.handleSubmit((values) => {
    // Deactivating an active person asks for confirmation before saving.
    if (member && member.status !== "INACTIVE" && !values.active) {
      setConfirmDeactivate(true);
      return;
    }
    save(values);
  });

  const resend = () =>
    startResend(async () => {
      const result = await resendInviteAction({ id: member!.id }).catch(() => ({
        ok: false as const,
        error: "generic" as const,
      }));
      if (!result.ok) {
        setServerError(result.error);
        return;
      }
      showToast(
        "success",
        t("users.toasts.resent.title"),
        t("users.toasts.resent.description", { name: member!.name }),
      );
    });

  const fieldError = (name: "name" | "email" | "jobTitle") => {
    const message = errors[name]?.message;
    return message ? t(`users.errors.${message}` as "users.errors.generic") : null;
  };

  const text = (name: "name" | "email" | "jobTitle", label: string, extra = {}) => (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={`member-${name}`}>{label}</Label>
      <Input
        id={`member-${name}`}
        autoComplete="off"
        aria-invalid={Boolean(errors[name])}
        {...extra}
        {...form.register(name)}
      />
      {fieldError(name) && <span className="text-xs text-destructive">{fieldError(name)}</span>}
    </div>
  );

  return (
    <>
      <SheetBody>
        <form id="member-form" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          {!member && (
            <p className="rounded-lg bg-status-tint px-3 py-2.5 text-[13px] leading-[18px]">
              {t("users.sheet.newNote")}
            </p>
          )}
          {text("name", t("users.sheet.name"))}
          {text("email", t("users.sheet.email"), { type: "email" })}
          {text("jobTitle", t("users.sheet.jobTitle"), {
            placeholder: t("users.sheet.jobTitlePlaceholder"),
          })}

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="member-access">{t("users.sheet.access")}</Label>
            <Controller
              control={form.control}
              name="access"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger id="member-access" className="h-10 w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ACCESS.map((a) => (
                      <SelectItem key={a} value={a}>
                        {t(`access.${a}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
            <span className="text-xs text-muted-foreground">{t(`accessHint.${access}`)}</span>
          </div>

          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-medium">{t("users.sheet.projects")}</legend>
            {projects.length === 0 && (
              <span className="text-xs text-muted-foreground">{t("users.sheet.noProjects")}</span>
            )}
            <Controller
              control={form.control}
              name="projectIds"
              render={({ field }) => (
                <>
                  {projects.map((p) => {
                    const asPm = pmProjects.has(p.id);
                    const id = `member-project-${p.id}`;
                    return (
                      <div key={p.id} className="flex items-center gap-2.5">
                        <Checkbox
                          id={id}
                          checked={asPm || field.value.includes(p.id)}
                          disabled={asPm}
                          aria-describedby={asPm ? `${id}-pm` : undefined}
                          onCheckedChange={(on) =>
                            field.onChange(
                              on ? [...field.value, p.id] : field.value.filter((x) => x !== p.id),
                            )
                          }
                        />
                        {/* The tag goes to the next line when it does not fit next to the name. */}
                        <Label
                          htmlFor={id}
                          className={cn("gap-2.5 font-normal", asPm && "flex-wrap gap-y-1")}
                        >
                          <span className="font-mono text-xs text-muted-foreground">{p.code}</span>
                          {p.name}
                          {asPm && (
                            <span
                              id={`${id}-pm`}
                              title={t("users.sheet.pmHint")}
                              className="rounded-full bg-status-tint px-2 text-xs font-semibold whitespace-nowrap text-primary"
                            >
                              {t("users.sheet.pmTag")}
                              <span className="sr-only"> · {t("users.sheet.pmHint")}</span>
                            </span>
                          )}
                        </Label>
                      </div>
                    );
                  })}
                </>
              )}
            />
          </fieldset>

          {member && (
            <div className="flex flex-col gap-3 border-t pt-4">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <Label htmlFor="member-active">{t("users.sheet.active")}</Label>
                  <p className="text-xs text-muted-foreground">{t("users.sheet.activeHelp")}</p>
                </div>
                <Controller
                  control={form.control}
                  name="active"
                  render={({ field }) => (
                    <Switch
                      id="member-active"
                      checked={field.value}
                      // Nobody deactivates themselves (the server rejects it too).
                      disabled={member.id === selfId && field.value}
                      onCheckedChange={field.onChange}
                    />
                  )}
                />
              </div>
              {member.status === "INVITED" && (
                <Button
                  type="button"
                  variant="outline"
                  className="h-9 self-start px-3"
                  disabled={resending}
                  onClick={resend}
                >
                  {resending ? t("users.sheet.resending") : t("users.sheet.resend")}
                </Button>
              )}
            </div>
          )}

          {serverError && (
            <FormError>{t(`users.errors.${serverError}` as "users.errors.generic")}</FormError>
          )}
        </form>
        {member && aliases && <MemberAliases aliases={aliases} />}
      </SheetBody>
      <SheetFooter>
        <SheetClose asChild>
          <Button type="button" variant="ghost" className="h-10 px-3.5">
            {t("users.sheet.cancel")}
          </Button>
        </SheetClose>
        <SubmitButton
          form="member-form"
          pending={pending}
          pendingLabel={t("users.sheet.saving")}
          className="h-10 w-auto px-4.5"
        >
          {member ? t("users.sheet.save") : t("users.sheet.sendInvite")}
        </SubmitButton>
      </SheetFooter>

      <AlertDialog open={confirmDeactivate} onOpenChange={setConfirmDeactivate}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("users.deactivate.title", { name: member?.name ?? "" })}
            </AlertDialogTitle>
            <AlertDialogDescription>{t("users.deactivate.description")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("users.deactivate.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                setConfirmDeactivate(false);
                save(form.getValues());
              }}
            >
              {t("users.deactivate.confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
