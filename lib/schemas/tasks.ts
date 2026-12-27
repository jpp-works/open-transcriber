import * as z from "zod";
import { isIsoDate } from "@/lib/dates";

// Task in a meeting, in the browser and on the server. The messages are translation keys
// (Meeting.task.errors.*).

export const taskSchema = z.object({
  text: z.string().trim().min(1, { error: "textRequired" }).max(500, { error: "textTooLong" }),
  ownerId: z.string().min(1, { error: "ownerRequired" }),
  /** YYYY-MM-DD or empty (no due date). */
  dueDate: z.string().refine((v) => v === "" || isIsoDate(v), { error: "invalidDue" }),
  notes: z.string().trim().max(2000, { error: "notesTooLong" }),
});

export type TaskInput = z.infer<typeof taskSchema>;

export const meetingTaskSchema = taskSchema.extend({
  meetingId: z.string().min(1),
  /** Empty: new task. */
  taskId: z.string(),
});

export const TASK_STATUSES = ["TODO", "DOING", "DONE"] as const;

/** Task board: create outside a meeting (with a project) or edit with the status. */
export const boardTaskSchema = taskSchema.extend({
  /** Empty: new task (outside a meeting). */
  taskId: z.string(),
  status: z.enum(TASK_STATUSES),
  /** Empty: no project (only counts for tasks outside a meeting). */
  projectId: z.string(),
});

export type BoardTaskInput = z.infer<typeof boardTaskSchema>;
