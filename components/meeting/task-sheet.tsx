"use client";

import { useTransition } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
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
import { useRouter } from "@/i18n/navigation";
import { taskSchema, type TaskInput } from "@/lib/schemas/tasks";
import { saveMeetingTaskAction } from "@/server/actions/tasks";
import type { MeetingTask } from "@/server/data/meeting-detail";
import type { MeetingViewData } from "./meeting-view";

// New task / Edit task in the meeting: Task, Owner, Due date and Details. Admin and PM choose the
// owner; a user is always their own owner.

export function TaskSheet({
  open,
  task,
  meeting,
  selfId,
  selfName,
  onOpenChange,
}: {
  open: boolean;
  /** null: new task. */
  task: MeetingTask | null;
  meeting: MeetingViewData;
  selfId: string;
  selfName: string;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("Meeting.task");
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent closeLabel={t("close")} className="sm:max-w-[460px]">
        <SheetHeader>
          <SheetTitle>{task ? t("editTitle") : t("newTitle")}</SheetTitle>
          <SheetDescription>{meeting.title}</SheetDescription>
        </SheetHeader>
        {/* Inside the panel: each opening starts with the task's values. */}
        <TaskForm
          key={task?.id ?? "new"}
          task={task}
          meeting={meeting}
          selfId={selfId}
          selfName={selfName}
          onDone={() => onOpenChange(false)}
        />
      </SheetContent>
    </Sheet>
  );
}

function TaskForm({
  task,
  meeting,
  selfId,
  selfName,
  onDone,
}: {
  task: MeetingTask | null;
  meeting: MeetingViewData;
  selfId: string;
  selfName: string;
  onDone: () => void;
}) {
  const t = useTranslations("Meeting.task");
  const toasts = useTranslations("Toasts");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const form = useForm<TaskInput>({
    resolver: zodResolver(taskSchema),
    defaultValues: {
      text: task?.text ?? "",
      ownerId: task?.ownerId ?? selfId,
      dueDate: task?.dueDate ?? "",
      notes: task?.notes ?? "",
    },
  });
  const { errors } = form.formState;
  const anyone = meeting.assignees === "anyone";
  const nameOf = (id: string) => meeting.colleagues.find((c) => c.id === id)?.name ?? "";
  const error = (name: keyof TaskInput) => {
    const message = errors[name]?.message;
    return message ? t(`errors.${message}` as "errors.textRequired") : null;
  };

  const onSubmit = form.handleSubmit((values) =>
    startTransition(async () => {
      const result = await saveMeetingTaskAction({
        ...values,
        meetingId: meeting.id,
        taskId: task?.id ?? "",
      }).catch(() => null);
      if (!result?.ok) {
        showToast("error", toasts("saveFailed.title"), toasts("saveFailed.description"));
        return;
      }
      const assignedToOther = values.ownerId !== selfId && values.ownerId !== task?.ownerId;
      showToast(
        "success",
        task ? t("toasts.updated") : t("toasts.created"),
        values.ownerId === selfId
          ? t("toasts.self")
          : assignedToOther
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
        <form id="task-form" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="task-text">{t("text")}</Label>
            <Textarea
              id="task-text"
              rows={2}
              placeholder={t("textPlaceholder")}
              aria-invalid={Boolean(errors.text)}
              {...form.register("text")}
            />
            {error("text") && <span className="text-xs text-destructive">{error("text")}</span>}
          </div>

          <div className="grid grid-cols-[minmax(0,1fr)_160px] gap-3 max-[23rem]:grid-cols-1">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="task-owner">{t("owner")}</Label>
              {anyone ? (
                <Controller
                  control={form.control}
                  name="ownerId"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger id="task-owner" className="h-10 w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {meeting.colleagues.map((c) => (
                          <SelectItem key={c.id} value={c.id}>
                            {c.id === selfId ? t("me", { name: c.name }) : c.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              ) : (
                <Input
                  id="task-owner"
                  readOnly
                  aria-readonly
                  value={
                    task && task.ownerId !== selfId ? task.ownerName : t("me", { name: selfName })
                  }
                  className="h-10 bg-muted"
                />
              )}
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="task-due">{t("due")}</Label>
              <Input
                id="task-due"
                type="date"
                className="h-10"
                aria-invalid={Boolean(errors.dueDate)}
                {...form.register("dueDate")}
              />
            </div>
          </div>
          {task?.mentionedName && (
            <span className="-mt-2 text-xs text-muted-foreground">
              {t("mentioned", { name: task.mentionedName })}
            </span>
          )}
          <span className="-mt-2 text-xs text-muted-foreground">
            {anyone ? t("ownerHint") : t("selfHint")}
          </span>
          {error("dueDate") && <span className="text-xs text-destructive">{error("dueDate")}</span>}

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="task-notes">{t("notes")}</Label>
            <Textarea
              id="task-notes"
              rows={4}
              placeholder={t("notesPlaceholder")}
              aria-invalid={Boolean(errors.notes)}
              {...form.register("notes")}
            />
            {error("notes") && <span className="text-xs text-destructive">{error("notes")}</span>}
          </div>
        </form>
      </SheetBody>
      <SheetFooter>
        <SheetClose asChild>
          <Button type="button" variant="ghost" className="h-10 px-3.5">
            {t("cancel")}
          </Button>
        </SheetClose>
        <SubmitButton
          form="task-form"
          pending={pending}
          pendingLabel={t("saving")}
          className="h-10 w-auto px-4.5"
        >
          {task ? t("save") : t("create")}
        </SubmitButton>
      </SheetFooter>
    </>
  );
}
