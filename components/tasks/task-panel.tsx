"use client";

import { useTransition } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { Video } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Controller, useForm } from "react-hook-form";
import { SubmitButton } from "@/components/auth/auth-card";
import { showToast } from "@/components/shell/toaster";
import { Button } from "@/components/ui/button";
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
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { Link, useRouter } from "@/i18n/navigation";
import type { AppLocale } from "@/i18n/routing";
import { formatShortDate } from "@/lib/format/dates";
import { boardTaskSchema, TASK_STATUSES, type BoardTaskInput } from "@/lib/schemas/tasks";
import { saveBoardTaskAction } from "@/server/actions/tasks";
import type { BoardTask } from "@/server/data/tasks";

// Task panel on the board: Task, Owner, Status, Due date, Details and Project (only for tasks
// outside a meeting). Shows the source meeting and who created it. Anyone who may not change it can
// only read.

export type TaskOptions = {
  assignees: "anyone" | "self";
  people: { id: string; name: string }[];
  projects: { id: string; code: string; name: string }[];
};

export function TaskPanel({
  open,
  onOpenChange,
  task,
  options,
  selfId,
  selfName,
  timeZone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** null: new task. */
  task: BoardTask | null;
  options: TaskOptions;
  selfId: string;
  selfName: string;
  timeZone: string;
}) {
  const t = useTranslations("Tasks.panel");
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent closeLabel={t("close")} className="sm:max-w-[460px]">
        <SheetHeader>
          <SheetTitle>{task ? t("editTitle") : t("newTitle")}</SheetTitle>
          {task && <Origin task={task} timeZone={timeZone} />}
        </SheetHeader>
        <PanelForm
          key={task?.id ?? "new"}
          task={task}
          options={options}
          selfId={selfId}
          selfName={selfName}
          onDone={() => onOpenChange(false)}
        />
      </SheetContent>
    </Sheet>
  );
}

function Origin({ task, timeZone }: { task: BoardTask; timeZone: string }) {
  const t = useTranslations("Tasks");
  const locale = useLocale() as AppLocale;
  const created = formatShortDate(new Date(task.createdAt), locale, new Date(), timeZone);
  return (
    <SheetDescription className="flex flex-col gap-0.5">
      <span className="inline-flex items-center gap-1.5">
        <Video aria-hidden className="size-3.5" strokeWidth={1.5} />
        {task.meeting ? (
          task.meeting.canOpen ? (
            <Link
              href={{ pathname: "/meetings/[id]", params: { id: task.meeting.id } }}
              className="text-primary hover:underline"
            >
              {task.meeting.title}
            </Link>
          ) : (
            task.meeting.title
          )
        ) : (
          t("noMeetingLong")
        )}
      </span>
      <span className="text-xs">
        {task.createdBy
          ? t("panel.byLine", { name: task.createdBy, date: created })
          : t("panel.byAI", { date: created })}
      </span>
      {task.mentionedName && (
        <span className="text-xs">{t("mentioned", { name: task.mentionedName })}</span>
      )}
    </SheetDescription>
  );
}

function PanelForm({
  task,
  options,
  selfId,
  selfName,
  onDone,
}: {
  task: BoardTask | null;
  options: TaskOptions;
  selfId: string;
  selfName: string;
  onDone: () => void;
}) {
  const t = useTranslations("Tasks");
  const columns = useTranslations("Tasks.columns");
  const toasts = useTranslations("Toasts");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const readOnly = !!task && !task.canUpdate;
  const anyone = options.assignees === "anyone";
  const form = useForm<BoardTaskInput>({
    resolver: zodResolver(boardTaskSchema),
    defaultValues: {
      taskId: task?.id ?? "",
      text: task?.text ?? "",
      ownerId: task?.owner.id ?? selfId,
      dueDate: task?.dueDate ?? "",
      notes: task?.notes ?? "",
      status: task?.status ?? "TODO",
      projectId: task?.project?.id ?? "",
    },
  });
  const { errors } = form.formState;
  const error = (name: "text" | "dueDate" | "notes") => {
    const message = errors[name]?.message;
    return message ? t(`panel.errors.${message}` as "panel.errors.textRequired") : null;
  };
  const nameOf = (id: string) => options.people.find((p) => p.id === id)?.name ?? "";

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const result = await saveBoardTaskAction(values).catch(() => null);
      if (!result?.ok) {
        showToast("error", toasts("saveFailed.title"), toasts("saveFailed.description"));
        return;
      }
      const reassigned = values.ownerId !== selfId && values.ownerId !== task?.owner.id;
      showToast(
        "success",
        task ? t("toasts.updated") : t("toasts.created"),
        !task && values.ownerId === selfId
          ? t("toasts.self")
          : reassigned
            ? t("toasts.assigned", { name: nameOf(values.ownerId) })
            : undefined,
      );
      onDone();
      router.refresh();
    }),
  );

  return (
    <>
      <SheetBody>
        <form id="board-task-form" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <fieldset disabled={readOnly} className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="board-task-text">{t("panel.text")}</Label>
              <Textarea
                id="board-task-text"
                rows={2}
                placeholder={t("panel.textPlaceholder")}
                aria-invalid={!!errors.text}
                {...form.register("text")}
              />
              {error("text") && <span className="text-xs text-destructive">{error("text")}</span>}
            </div>

            <div className="grid grid-cols-2 gap-3 max-[23rem]:grid-cols-1">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="board-task-owner">{t("panel.owner")}</Label>
                {anyone && !readOnly ? (
                  <Controller
                    control={form.control}
                    name="ownerId"
                    render={({ field }) => (
                      <Select value={field.value} onValueChange={field.onChange}>
                        <SelectTrigger id="board-task-owner" className="h-10 w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {options.people.map((p) => (
                            <SelectItem key={p.id} value={p.id}>
                              {p.id === selfId ? t("panel.me", { name: p.name }) : p.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  />
                ) : (
                  <Input
                    id="board-task-owner"
                    readOnly
                    value={
                      task && task.owner.id !== selfId
                        ? task.owner.name
                        : t("panel.me", { name: selfName })
                    }
                    className="h-10 bg-muted"
                  />
                )}
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="board-task-status">{t("panel.status")}</Label>
                <Controller
                  control={form.control}
                  name="status"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange} disabled={readOnly}>
                      <SelectTrigger id="board-task-status" className="h-10 w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {TASK_STATUSES.map((s) => (
                          <SelectItem key={s} value={s}>
                            {columns(s)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              </div>
            </div>
            {!readOnly && (
              <span className="-mt-2 text-xs text-muted-foreground">
                {anyone ? t("panel.ownerHint") : t("panel.selfHint")}
              </span>
            )}

            <div className="grid grid-cols-2 gap-3 max-[23rem]:grid-cols-1">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="board-task-due">{t("panel.due")}</Label>
                <Input
                  id="board-task-due"
                  type="date"
                  className="h-10"
                  aria-invalid={!!errors.dueDate}
                  {...form.register("dueDate")}
                />
              </div>
              {/* Project: only for tasks created outside a meeting. */}
              {!task?.meeting && (
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="board-task-project">{t("panel.project")}</Label>
                  <Controller
                    control={form.control}
                    name="projectId"
                    render={({ field }) => (
                      <Select
                        value={field.value || "none"}
                        onValueChange={(v) => field.onChange(v === "none" ? "" : v)}
                        disabled={readOnly}
                      >
                        <SelectTrigger id="board-task-project" className="h-10 w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">{t("panel.noProject")}</SelectItem>
                          {options.projects.map((p) => (
                            <SelectItem key={p.id} value={p.id}>
                              <span className="font-mono text-xs text-muted-foreground">
                                {p.code}
                              </span>{" "}
                              {p.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  />
                </div>
              )}
            </div>
            {error("dueDate") && (
              <span className="text-xs text-destructive">{error("dueDate")}</span>
            )}

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="board-task-notes">{t("panel.notes")}</Label>
              <Textarea
                id="board-task-notes"
                rows={4}
                placeholder={t("panel.notesPlaceholder")}
                {...form.register("notes")}
              />
              {error("notes") && <span className="text-xs text-destructive">{error("notes")}</span>}
            </div>
          </fieldset>
          {readOnly && (
            <p className="rounded-md bg-muted px-3 py-2.5 text-[13px] text-muted-foreground">
              {t("panel.readOnly")}
            </p>
          )}
        </form>
      </SheetBody>
      <SheetFooter>
        <SheetClose asChild>
          <Button type="button" variant="ghost" className="h-10 px-3.5">
            {readOnly ? t("panel.close") : t("panel.cancel")}
          </Button>
        </SheetClose>
        {!readOnly && (
          <SubmitButton
            form="board-task-form"
            pending={pending}
            pendingLabel={t("panel.saving")}
            className="h-10 w-auto px-4.5"
          >
            {task ? t("panel.save") : t("panel.create")}
          </SubmitButton>
        )}
      </SheetFooter>
    </>
  );
}
