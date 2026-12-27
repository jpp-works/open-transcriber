"use server";

import * as z from "zod";
import { boardTaskSchema, meetingTaskSchema, TASK_STATUSES } from "@/lib/schemas/tasks";
import { ctxCan, type MemberCtx } from "@/server/auth/context";
import { taskAssignees } from "@/server/auth/permissions";
import { getActionCtx } from "@/server/auth/session";
import { audit, changes } from "@/server/data/audit";
import { forCompany } from "@/server/data/db";
import { meetingRelation } from "@/server/data/meeting-detail";
import { visibleMeetings } from "@/server/data/meetings";
import { warnByEmail } from "@/server/notifications/email-warning";

// Meeting tasks: create, edit and mark as done. Admin and PM assign to any colleague; a user only
// to themselves. The owner, the project's PM or the admin can change it. Whoever gets a task from
// someone else is notified.

export type TaskError = "invalidInput" | "notFound" | "forbidden" | "ownerNotAllowed";
export type TaskResult = { ok: true; id: string } | { ok: false; error: TaskError };

async function memberCtx(): Promise<MemberCtx | null> {
  const ctx = await getActionCtx();
  return ctx?.kind === "member" ? ctx : null;
}

const dueOf = (value: string) => (value ? new Date(`${value}T00:00:00Z`) : null);

/** Create (empty taskId) or edit a meeting's task. */
export async function saveMeetingTaskAction(input: unknown): Promise<TaskResult> {
  const ctx = await memberCtx();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = meetingTaskSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalidInput" };
  const { meetingId, taskId, text, ownerId, dueDate, notes } = parsed.data;

  const db = forCompany(ctx.companyId);
  const meeting = await db.meeting.findFirst({
    where: { AND: [{ id: meetingId }, visibleMeetings(ctx)] },
    include: { participants: { select: { memberId: true } } },
  });
  if (!meeting) return { ok: false, error: "notFound" };
  // The owner is always an active colleague in the company (the scope guarantees the company).
  const owner = await db.member.findFirst({ where: { id: ownerId, status: "ACTIVE" } });
  if (!owner) return { ok: false, error: "ownerNotAllowed" };
  const selfOnly = taskAssignees(ctx) !== "anyone";

  const values = { text, ownerId, dueDate: dueOf(dueDate), notes: notes || null };

  if (!taskId) {
    const scope = { projectId: meeting.projectId, meeting: meetingRelation(ctx, meeting) };
    if (!ctxCan(ctx, "task.create", scope)) return { ok: false, error: "forbidden" };
    if (selfOnly && ownerId !== ctx.memberId) return { ok: false, error: "ownerNotAllowed" };
    const task = await db.$transaction(async (tx) => {
      const created = await tx.task.create({
        data: {
          companyId: ctx.companyId,
          ...values,
          createdById: ctx.memberId,
          projectId: meeting.projectId,
          meetingId,
        },
      });
      await audit(tx, ctx, {
        entityType: "Task",
        entityId: created.id,
        action: "task.created",
        after: { ...values, dueDate, meetingId },
      });
      if (ownerId !== ctx.memberId) await notifyAssigned(tx, ctx, ownerId, created.id, text);
      return created;
    });
    if (ownerId !== ctx.memberId) warnByEmail([ownerId]);
    return { ok: true, id: task.id };
  }

  const task = await db.task.findFirst({ where: { id: taskId, meetingId } });
  if (!task) return { ok: false, error: "notFound" };
  if (!ctxCan(ctx, "task.update", { projectId: task.projectId, assigneeMemberId: task.ownerId })) {
    return { ok: false, error: "forbidden" };
  }
  // A user cannot pass their tasks on to other people.
  if (selfOnly && ownerId !== task.ownerId) return { ok: false, error: "ownerNotAllowed" };
  const diff = changes(
    {
      text: task.text,
      ownerId: task.ownerId,
      dueDate: task.dueDate?.toISOString().slice(0, 10) ?? "",
      notes: task.notes,
    },
    { text, ownerId, dueDate, notes: notes || null },
  );
  if (!diff.changed) return { ok: true, id: task.id };
  await db.$transaction(async (tx) => {
    await tx.task.update({ where: { id: task.id }, data: values });
    await audit(tx, ctx, {
      entityType: "Task",
      entityId: task.id,
      action: "task.updated",
      before: diff.before,
      after: diff.after,
    });
    if (ownerId !== task.ownerId && ownerId !== ctx.memberId) {
      await notifyAssigned(tx, ctx, ownerId, task.id, text);
    }
  });
  if (ownerId !== task.ownerId && ownerId !== ctx.memberId) warnByEmail([ownerId]);
  return { ok: true, id: task.id };
}

type Tx = Parameters<Parameters<ReturnType<typeof forCompany>["$transaction"]>[0]>[0];

/** "Marta Silva assigned you a task · Send revised proposal…" */
async function notifyAssigned(
  tx: Tx,
  ctx: MemberCtx,
  recipientId: string,
  taskId: string,
  text: string,
) {
  await tx.notification.create({
    data: {
      companyId: ctx.companyId,
      recipientId,
      type: "TASK_ASSIGNED",
      entityType: "Task",
      entityId: taskId,
      data: { by: ctx.memberId, task: text },
    },
  });
}

/** The checkbox in the meeting: done or to do again. */
export async function setTaskDoneAction(taskId: unknown, done: unknown): Promise<TaskResult> {
  const ctx = await memberCtx();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = z
    .object({ taskId: z.string().min(1), done: z.boolean() })
    .safeParse({ taskId, done });
  if (!parsed.success) return { ok: false, error: "invalidInput" };
  const db = forCompany(ctx.companyId);
  const task = await db.task.findFirst({ where: { id: parsed.data.taskId } });
  if (!task) return { ok: false, error: "notFound" };
  if (!ctxCan(ctx, "task.update", { projectId: task.projectId, assigneeMemberId: task.ownerId })) {
    return { ok: false, error: "forbidden" };
  }
  const status = parsed.data.done ? "DONE" : "TODO";
  if (task.status === status || (!parsed.data.done && task.status !== "DONE")) {
    return { ok: true, id: task.id };
  }
  await db.$transaction(async (tx) => {
    await tx.task.update({
      where: { id: task.id },
      data: { status, doneAt: parsed.data.done ? new Date() : null },
    });
    await audit(tx, ctx, {
      entityType: "Task",
      entityId: task.id,
      action: "task.status",
      before: { status: task.status },
      after: { status },
    });
  });
  return { ok: true, id: task.id };
}

/** Task board: drag a card to another column (or change the Status). */
export async function setTaskStatusAction(taskId: unknown, status: unknown): Promise<TaskResult> {
  const ctx = await memberCtx();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = z
    .object({ taskId: z.string().min(1), status: z.enum(TASK_STATUSES) })
    .safeParse({ taskId, status });
  if (!parsed.success) return { ok: false, error: "invalidInput" };
  const db = forCompany(ctx.companyId);
  const task = await db.task.findFirst({ where: { id: parsed.data.taskId } });
  if (!task) return { ok: false, error: "notFound" };
  if (!ctxCan(ctx, "task.update", { projectId: task.projectId, assigneeMemberId: task.ownerId })) {
    return { ok: false, error: "forbidden" };
  }
  if (task.status === parsed.data.status) return { ok: true, id: task.id };
  await db.$transaction(async (tx) => {
    await tx.task.update({
      where: { id: task.id },
      data: {
        status: parsed.data.status,
        doneAt: parsed.data.status === "DONE" ? new Date() : null,
      },
    });
    await audit(tx, ctx, {
      entityType: "Task",
      entityId: task.id,
      action: "task.status",
      before: { status: task.status },
      after: { status: parsed.data.status },
    });
  });
  return { ok: true, id: task.id };
}

/**
 * Task board: "New task" (outside a meeting, with an optional project) or edit any task the person
 * may change, with its Status. The project only changes on tasks outside a meeting (the others
 * follow the meeting's project).
 */
export async function saveBoardTaskAction(input: unknown): Promise<TaskResult> {
  const ctx = await memberCtx();
  if (!ctx) return { ok: false, error: "forbidden" };
  const parsed = boardTaskSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalidInput" };
  const { taskId, text, ownerId, dueDate, notes, status, projectId } = parsed.data;
  const db = forCompany(ctx.companyId);
  const owner = await db.member.findFirst({ where: { id: ownerId, status: "ACTIVE" } });
  if (!owner) return { ok: false, error: "ownerNotAllowed" };
  if (projectId && !(await db.project.findFirst({ where: { id: projectId } }))) {
    return { ok: false, error: "invalidInput" };
  }
  const selfOnly = taskAssignees(ctx) !== "anyone";
  const values = {
    text,
    ownerId,
    dueDate: dueOf(dueDate),
    notes: notes || null,
    status,
    doneAt: status === "DONE" ? new Date() : null,
  };

  if (!taskId) {
    if (!ctxCan(ctx, "task.create")) return { ok: false, error: "forbidden" };
    if (selfOnly && ownerId !== ctx.memberId) return { ok: false, error: "ownerNotAllowed" };
    const created = await db.$transaction(async (tx) => {
      const task = await tx.task.create({
        data: {
          companyId: ctx.companyId,
          ...values,
          createdById: ctx.memberId,
          projectId: projectId || null,
        },
      });
      await audit(tx, ctx, {
        entityType: "Task",
        entityId: task.id,
        action: "task.created",
        after: { text, ownerId, dueDate, status, projectId: projectId || null },
      });
      if (ownerId !== ctx.memberId) await notifyAssigned(tx, ctx, ownerId, task.id, text);
      return task;
    });
    if (ownerId !== ctx.memberId) warnByEmail([ownerId]);
    return { ok: true, id: created.id };
  }

  const task = await db.task.findFirst({ where: { id: taskId } });
  if (!task) return { ok: false, error: "notFound" };
  if (!ctxCan(ctx, "task.update", { projectId: task.projectId, assigneeMemberId: task.ownerId })) {
    return { ok: false, error: "forbidden" };
  }
  if (selfOnly && ownerId !== task.ownerId) return { ok: false, error: "ownerNotAllowed" };
  const nextProject = task.meetingId ? task.projectId : projectId || null;
  const diff = changes(
    {
      text: task.text,
      ownerId: task.ownerId,
      dueDate: task.dueDate?.toISOString().slice(0, 10) ?? "",
      notes: task.notes,
      status: task.status,
      projectId: task.projectId,
    },
    { text, ownerId, dueDate, notes: notes || null, status, projectId: nextProject },
  );
  if (!diff.changed) return { ok: true, id: task.id };
  await db.$transaction(async (tx) => {
    await tx.task.update({
      where: { id: task.id },
      data: {
        ...values,
        // Keeps when it was done, if it was already done.
        doneAt: status === "DONE" ? (task.doneAt ?? new Date()) : null,
        projectId: nextProject,
      },
    });
    await audit(tx, ctx, {
      entityType: "Task",
      entityId: task.id,
      action: "task.updated",
      before: diff.before,
      after: diff.after,
    });
    if (ownerId !== task.ownerId && ownerId !== ctx.memberId) {
      await notifyAssigned(tx, ctx, ownerId, task.id, text);
    }
  });
  if (ownerId !== task.ownerId && ownerId !== ctx.memberId) warnByEmail([ownerId]);
  return { ok: true, id: task.id };
}
