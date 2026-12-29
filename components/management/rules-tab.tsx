"use client";

import { useState, useTransition } from "react";
import { Plus } from "lucide-react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { Controller, useForm, useWatch } from "react-hook-form";
import { SubmitButton } from "@/components/auth/auth-card";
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
import type { AccessRole } from "@/generated/prisma/client";
import { cn } from "@/lib/utils";
import { RULE_KINDS, sharingRuleSchema, type SharingRuleInput } from "@/lib/schemas/sharing-rules";
import {
  createSharingRuleAction,
  deleteSharingRuleAction,
  setSharingRuleEnabledAction,
  updateSharingRuleAction,
} from "@/server/actions/sharing-rules";
import type { SharingRuleRow } from "@/server/data/management";

// Admin › Auto-sharing: the rules as cards ("When … → share with …", "Includes: …"), each with its
// switch and "Edit"; "New rule" and "Edit" open the side panel. Deleting asks for confirmation.

type Person = { id: string; name: string; access: AccessRole };
type Project = { id: string; name: string };

export function RulesTab({
  rules,
  projects,
  people,
}: {
  rules: SharingRuleRow[];
  projects: Project[];
  people: Person[];
}) {
  const t = useTranslations("Management.rules");
  const [editing, setEditing] = useState<SharingRuleRow | "new" | null>(null);
  const [open, setOpen] = useState(false);

  const when = (rule: SharingRuleRow) =>
    rule.kind === "PROJECT"
      ? t("whenPROJECT", { project: rule.projectName ?? "" })
      : t(`when${rule.kind}`);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-6 max-md:flex-col max-md:gap-3">
        <p className="max-w-[620px] text-muted-foreground">{t("help")}</p>
        <Button
          type="button"
          className="h-10 gap-2 px-4 max-md:h-12 max-md:w-full max-md:text-[15px]"
          onClick={() => {
            setEditing("new");
            setOpen(true);
          }}
        >
          <Plus aria-hidden className="size-4" strokeWidth={1.5} />
          {t("new")}
        </Button>
      </div>
      {rules.map((rule) => (
        <RuleCard
          key={rule.id}
          rule={rule}
          when={when(rule)}
          onEdit={() => {
            setEditing(rule);
            setOpen(true);
          }}
        />
      ))}
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent closeLabel={t("form.close")}>
          <SheetHeader>
            <SheetTitle>
              {editing && editing !== "new" ? t("form.editTitle") : t("form.newTitle")}
            </SheetTitle>
          </SheetHeader>
          {editing && (
            <RuleForm
              key={editing === "new" ? "new" : editing.id}
              rule={editing === "new" ? null : editing}
              projects={projects}
              people={people}
              onDone={() => setOpen(false)}
            />
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function RuleCard({
  rule,
  when,
  onEdit,
}: {
  rule: SharingRuleRow;
  when: string;
  onEdit: () => void;
}) {
  const t = useTranslations("Management.rules");
  const toasts = useTranslations("Toasts");
  const router = useRouter();
  const [enabled, setEnabled] = useState(rule.enabled);
  const [pending, startTransition] = useTransition();

  const recipients = [
    ...rule.people.map((p) => p.name),
    ...(rule.kind === "PROJECT" && rule.team ? [t("team")] : []),
    ...(rule.externals ? [t("externals")] : []),
  ];
  const parts = [
    t("parts.summary"),
    ...(rule.includeTasks ? [t("parts.tasks")] : []),
    ...(rule.includeTranscript ? [t("parts.transcript")] : []),
  ].join(", ");

  const toggle = (on: boolean) => {
    setEnabled(on);
    startTransition(async () => {
      const result = await setSharingRuleEnabledAction(rule.id, on).catch(() => null);
      if (!result?.ok) {
        setEnabled(!on);
        showToast("error", toasts("saveFailed.title"), toasts("saveFailed.description"));
        return;
      }
      showToast(on ? "success" : "info", on ? t("toasts.on") : t("toasts.off"), when);
      router.refresh();
    });
  };

  return (
    <section
      aria-label={when}
      className="flex items-center justify-between gap-6 rounded-lg border bg-card px-5 py-4 shadow-card max-md:flex-col max-md:items-stretch max-md:gap-3 max-md:px-4"
    >
      <div
        className={cn(
          "flex min-w-0 flex-col gap-2 transition-opacity duration-(--duration-fast)",
          !enabled && "opacity-60",
        )}
      >
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-sm">
          <span className="text-muted-foreground">{t("when")}</span>
          <span className="rounded-full bg-secondary px-2.5 py-0.5 font-medium">{when}</span>
          <span className="text-muted-foreground">→ {t("shareWith")}</span>
          {recipients.map((name) => (
            <span
              key={name}
              className="rounded-full bg-status-tint px-2.5 py-0.5 font-medium text-primary"
            >
              {name}
            </span>
          ))}
        </div>
        <span className="text-[13px] text-muted-foreground">{t("includes", { parts })}</span>
      </div>
      <div
        className={cn(
          "flex flex-none items-center gap-3 max-md:justify-between",
          !enabled && "opacity-60",
        )}
      >
        <Switch
          checked={enabled}
          disabled={pending}
          onCheckedChange={toggle}
          aria-label={`${t("toggle")}: ${when}`}
        />
        <Button
          type="button"
          variant="outline"
          className="h-8 px-3 max-md:h-10 max-md:px-4"
          onClick={onEdit}
        >
          {t("edit")}
        </Button>
      </div>
    </section>
  );
}

function RuleForm({
  rule,
  projects,
  people,
  onDone,
}: {
  rule: SharingRuleRow | null;
  projects: Project[];
  people: Person[];
  onDone: () => void;
}) {
  const t = useTranslations("Management.rules");
  const toasts = useTranslations("Toasts");
  const access = useTranslations("Management.access");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [deleting, startDeleting] = useTransition();
  const [confirm, setConfirm] = useState(false);
  const form = useForm<SharingRuleInput>({
    resolver: zodResolver(sharingRuleSchema),
    defaultValues: rule
      ? {
          kind: rule.kind,
          projectId: rule.projectId,
          team: rule.team,
          externals: rule.externals,
          memberIds: rule.people.map((p) => p.id),
          includeTasks: rule.includeTasks,
          includeTranscript: rule.includeTranscript,
        }
      : {
          // Defaults: meetings of the first project, with the team and the tasks.
          kind: projects.length ? "PROJECT" : "ALL",
          projectId: projects[0]?.id ?? null,
          team: projects.length > 0,
          externals: false,
          memberIds: [],
          includeTasks: true,
          includeTranscript: false,
        },
  });
  const kind = useWatch({ control: form.control, name: "kind" });
  const noRecipients = form.formState.errors.memberIds?.message === "noRecipients";

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const result = await (
        rule ? updateSharingRuleAction(rule.id, values) : createSharingRuleAction(values)
      ).catch(() => null);
      if (!result?.ok) {
        showToast("error", toasts("saveFailed.title"), toasts("saveFailed.description"));
        return;
      }
      showToast("success", rule ? t("toasts.updated") : t("toasts.created"));
      onDone();
      router.refresh();
    }),
  );

  const remove = () =>
    startDeleting(async () => {
      const result = rule ? await deleteSharingRuleAction(rule.id).catch(() => null) : null;
      if (!result?.ok) {
        showToast("error", toasts("saveFailed.title"), toasts("saveFailed.description"));
        return;
      }
      showToast("success", t("toasts.deleted"));
      onDone();
      router.refresh();
    });

  const checkbox = (
    name: "team" | "externals" | "includeTasks" | "includeTranscript",
    label: string,
  ) => (
    <Controller
      control={form.control}
      name={name}
      render={({ field }) => (
        <div className="flex items-center gap-2.5">
          <Checkbox
            id={`rule-${name}`}
            checked={field.value}
            onCheckedChange={(v) => field.onChange(v === true)}
          />
          <Label htmlFor={`rule-${name}`} className="font-normal">
            {label}
          </Label>
        </div>
      )}
    />
  );

  return (
    <>
      <SheetBody>
        <form id="rule-form" onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="rule-kind">{t("form.kind")}</Label>
            <Controller
              control={form.control}
              name="kind"
              render={({ field }) => (
                <Select
                  value={field.value}
                  onValueChange={(value) => {
                    field.onChange(value);
                    if (value === "PROJECT" && !form.getValues("projectId")) {
                      form.setValue("projectId", projects[0]?.id ?? null);
                    }
                  }}
                >
                  <SelectTrigger id="rule-kind" className="h-10 w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {RULE_KINDS.filter((k) => k !== "PROJECT" || projects.length > 0).map((k) => (
                      <SelectItem key={k} value={k}>
                        {t(`form.kind${k}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </div>
          {kind === "PROJECT" && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="rule-project">{t("form.project")}</Label>
              <Controller
                control={form.control}
                name="projectId"
                render={({ field }) => (
                  <Select value={field.value ?? undefined} onValueChange={field.onChange}>
                    <SelectTrigger id="rule-project" className="h-10 w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {projects.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            </div>
          )}
          <fieldset
            className="flex flex-col gap-2.5"
            aria-describedby={noRecipients ? "rule-recipients-error" : undefined}
          >
            <legend className="mb-2 text-sm font-medium">{t("form.to")}</legend>
            {kind === "PROJECT" && checkbox("team", t("team"))}
            {checkbox("externals", t("externals"))}
            <div className="my-1 h-px bg-border" />
            <Controller
              control={form.control}
              name="memberIds"
              render={({ field }) => (
                <div className="flex flex-col gap-2.5">
                  {people.map((person) => (
                    <div key={person.id} className="flex items-center gap-2.5">
                      <Checkbox
                        id={`rule-person-${person.id}`}
                        checked={field.value.includes(person.id)}
                        onCheckedChange={(v) =>
                          field.onChange(
                            v === true
                              ? [...field.value, person.id]
                              : field.value.filter((id) => id !== person.id),
                          )
                        }
                      />
                      <Label
                        htmlFor={`rule-person-${person.id}`}
                        className="flex-1 justify-between font-normal"
                      >
                        {person.name}
                        <span className="text-xs text-muted-foreground">
                          {access(person.access)}
                        </span>
                      </Label>
                    </div>
                  ))}
                </div>
              )}
            />
            {noRecipients && (
              <span id="rule-recipients-error" role="alert" className="text-xs text-destructive">
                {t("form.noRecipients")}
              </span>
            )}
          </fieldset>
          <fieldset className="flex flex-col gap-2.5">
            <legend className="mb-2 text-sm font-medium">{t("form.include")}</legend>
            {/* The summary and the decisions are always sent. */}
            <div className="flex items-center gap-2.5">
              <Checkbox id="rule-summary" checked disabled />
              <Label htmlFor="rule-summary" className="font-normal">
                {t("form.includeSummary")}
              </Label>
            </div>
            {checkbox("includeTasks", t("form.includeTasks"))}
            {checkbox("includeTranscript", t("form.includeTranscript"))}
          </fieldset>
          <p className="rounded-md bg-status-tint px-3 py-2.5 text-[13px]">{t("form.note")}</p>
        </form>
      </SheetBody>
      <SheetFooter className="justify-between">
        <span>
          {rule && (
            <Button
              type="button"
              variant="ghost"
              className="h-10 px-3.5 text-destructive hover:text-destructive"
              disabled={deleting}
              onClick={() => setConfirm(true)}
            >
              {t("form.delete")}
            </Button>
          )}
        </span>
        <span className="flex items-center gap-2">
          <SheetClose asChild>
            <Button type="button" variant="ghost" className="h-10 px-3.5">
              {t("form.cancel")}
            </Button>
          </SheetClose>
          <SubmitButton
            form="rule-form"
            pending={pending}
            pendingLabel={t("form.saving")}
            className="h-10 w-auto px-4.5"
          >
            {t("form.save")}
          </SubmitButton>
        </span>
      </SheetFooter>
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("confirm.title")}</AlertDialogTitle>
            <AlertDialogDescription>{t("confirm.description")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("confirm.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                setConfirm(false);
                remove();
              }}
            >
              {t("confirm.confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
