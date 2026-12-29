"use client";

import { useTransition } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { Controller, useForm } from "react-hook-form";
import { SubmitButton } from "@/components/auth/auth-card";
import { showToast } from "@/components/shell/toaster";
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
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useRouter } from "@/i18n/navigation";
import {
  botSettingsSchema,
  summarySettingsSchema,
  type BotSettingsInput,
  type SummarySettingsInput,
} from "@/lib/schemas/settings";
import { saveBotSettingsAction, saveSummarySettingsAction } from "@/server/actions/settings";

// Admin › Assistant and integrations: on the left, how the assistant appears in meetings and the
// summary instructions; on the right, the calendars and the assistant account for invitations.

const WAIT = [5, 10, 15] as const;

export function AssistantTab({
  bot,
  summary,
  aside,
}: {
  bot: BotSettingsInput;
  summary: SummarySettingsInput;
  /** Calendars and email invitations. */
  aside: React.ReactNode;
}) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,588px)] items-start gap-6 max-lg:grid-cols-1">
      <div className="flex min-w-0 flex-col gap-6">
        <BotCard initial={bot} />
        <SummaryCard initial={summary} />
      </div>
      <div className="flex min-w-0 flex-col gap-6">{aside}</div>
    </div>
  );
}

function Card({
  title,
  help,
  children,
}: {
  title: string;
  help?: string;
  children: React.ReactNode;
}) {
  return (
    <section aria-label={title} className="overflow-hidden rounded-lg border bg-card shadow-card">
      <header className="border-b px-5 py-4">
        <h2 className="text-base font-semibold">{title}</h2>
        {help && <p className="text-[13px] text-muted-foreground">{help}</p>}
      </header>
      {children}
    </section>
  );
}

export { Card as SettingsCard };

function BotCard({ initial }: { initial: BotSettingsInput }) {
  const t = useTranslations("Management.assistant.bot");
  const toasts = useTranslations("Toasts");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const form = useForm<BotSettingsInput>({
    resolver: zodResolver(botSettingsSchema),
    defaultValues: initial,
  });
  const { errors } = form.formState;

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const result = await saveBotSettingsAction(values).catch(() => null);
      if (!result?.ok) {
        showToast("error", toasts("saveFailed.title"), toasts("saveFailed.description"));
        return;
      }
      showToast("success", t("saved"));
      form.reset(values);
      router.refresh();
    }),
  );

  return (
    <Card title={t("title")} help={t("help")}>
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4 p-5">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="bot-name">{t("name")}</Label>
          <Input
            id="bot-name"
            className="h-10"
            aria-invalid={!!errors.botName}
            {...form.register("botName")}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="bot-message">{t("message")}</Label>
          <Textarea
            id="bot-message"
            rows={3}
            aria-invalid={!!errors.joinMessage}
            aria-describedby="bot-message-help"
            {...form.register("joinMessage")}
          />
          <span id="bot-message-help" className="text-xs text-muted-foreground">
            {t("messageHelp")}
          </span>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="bot-wait">{t("wait")}</Label>
          <Controller
            control={form.control}
            name="waitingRoomMinutes"
            render={({ field }) => (
              <Select value={String(field.value)} onValueChange={(v) => field.onChange(Number(v))}>
                <SelectTrigger id="bot-wait" className="h-10 w-50" aria-describedby="bot-wait-help">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {WAIT.map((minutes) => (
                    <SelectItem key={minutes} value={String(minutes)}>
                      {t("waitOption", { minutes })}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
          <span id="bot-wait-help" className="text-xs text-muted-foreground">
            {t("waitHelp")}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <div>
            <Label htmlFor="bot-auto">{t("autoJoin")}</Label>
            <p className="text-xs text-muted-foreground">{t("autoJoinHelp")}</p>
          </div>
          <Controller
            control={form.control}
            name="autoJoin"
            render={({ field }) => (
              <Switch id="bot-auto" checked={field.value} onCheckedChange={field.onChange} />
            )}
          />
        </div>
        <div className="flex justify-end">
          <SubmitButton pending={pending} pendingLabel={t("saving")} className="h-10 w-auto px-4.5">
            {t("save")}
          </SubmitButton>
        </div>
      </form>
    </Card>
  );
}

function SummaryCard({ initial }: { initial: SummarySettingsInput }) {
  const t = useTranslations("Management.assistant.summary");
  const toasts = useTranslations("Toasts");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const form = useForm<SummarySettingsInput>({
    resolver: zodResolver(summarySettingsSchema),
    defaultValues: initial,
  });

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const result = await saveSummarySettingsAction(values).catch(() => null);
      if (!result?.ok) {
        showToast("error", toasts("saveFailed.title"), toasts("saveFailed.description"));
        return;
      }
      showToast("success", t("saved.title"), t("saved.description"));
      form.reset(values);
      router.refresh();
    }),
  );

  const sections = [
    ["includeDecisions", t("sectionDecisions")],
    ["includeTasks", t("sectionTasks")],
    ["includeOpenPoints", t("sectionOpenPoints")],
  ] as const;

  return (
    <Card title={t("title")} help={t("help")}>
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4 p-5">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="summary-instructions">{t("instructions")}</Label>
          <Textarea
            id="summary-instructions"
            rows={5}
            placeholder={t("instructionsPlaceholder")}
            aria-describedby="summary-instructions-note"
            {...form.register("instructions")}
          />
          <span id="summary-instructions-note" className="text-xs text-muted-foreground">
            {t("instructionsNote")}
          </span>
        </div>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">{t("sections")}</legend>
          {/* The summary itself is always included. */}
          <div className="flex items-center gap-2.5">
            <Checkbox id="summary-section-summary" checked disabled />
            <Label htmlFor="summary-section-summary" className="font-normal">
              {t("sectionSummary")}
            </Label>
          </div>
          {sections.map(([name, label]) => (
            <Controller
              key={name}
              control={form.control}
              name={name}
              render={({ field }) => (
                <div className="flex items-center gap-2.5">
                  <Checkbox
                    id={`summary-${name}`}
                    checked={field.value}
                    onCheckedChange={(v) => field.onChange(v === true)}
                  />
                  <Label htmlFor={`summary-${name}`} className="font-normal">
                    {label}
                  </Label>
                </div>
              )}
            />
          ))}
        </fieldset>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="summary-language">{t("language")}</Label>
          <Controller
            control={form.control}
            name="language"
            render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger id="summary-language" className="h-10 w-65">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="same">{t("languageSame")}</SelectItem>
                  <SelectItem value="pt">{t("languagePt")}</SelectItem>
                  <SelectItem value="en">{t("languageEn")}</SelectItem>
                </SelectContent>
              </Select>
            )}
          />
        </div>
        <div className="flex justify-end">
          <SubmitButton pending={pending} pendingLabel={t("saving")} className="h-10 w-auto px-4.5">
            {t("save")}
          </SubmitButton>
        </div>
      </form>
    </Card>
  );
}
