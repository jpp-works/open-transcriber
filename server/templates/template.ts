import "server-only";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import {
  MAX_FILE_BYTES,
  MAX_UNZIPPED_BYTES,
  unzippedSize,
  zipEntries,
} from "@/server/documents/extract";

// Minutes template per project. The type is checked by content and the zip's real size before
// opening it; checking and filling run in a worker with limited memory and time (fill.mjs), so a
// heavy template does not block the app.

export const TEMPLATE_FIELDS = [
  "titulo",
  "data",
  "hora",
  "projeto",
  "cliente",
  "participantes",
  "resumo",
  "decisoes",
  "tarefas",
  "notas",
] as const;
export type TemplateField = (typeof TEMPLATE_FIELDS)[number];

export const TEMPLATE_TIMEOUT_MS = 20_000;
const WORKER_HEAP_MB = 512;

export type TemplateError =
  | "type"
  | "tooBig"
  | "unreadable"
  | "macros"
  | "embedded"
  | "external"
  | "fields"
  | "noFields"
  | "special"
  | "malformed";

export type Inspected =
  | { ok: true; bytes: Uint8Array; fields: TemplateField[] }
  | { ok: false; error: TemplateError; detail?: string | null };

type WorkerReply =
  | { ok: true; bytes: Uint8Array; fields?: TemplateField[] }
  | { error: TemplateError; detail?: string | null };

/** At most 2 templates read or filled at the same time (each may use 512 MB). */
const MAX_RUNNING = 2;
let running = 0;
const waiting: (() => void)[] = [];

async function limited<T>(task: () => Promise<T>): Promise<T> {
  if (running >= MAX_RUNNING) await new Promise<void>((resolve) => waiting.push(resolve));
  running++;
  try {
    return await task();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

/** How many are running and waiting (for the tests). */
export const workerLoad = () => ({ running, waiting: waiting.length });

function runWorker(workerData: object, timeoutMs: number) {
  return limited(() => startWorker(workerData, timeoutMs));
}

function startWorker(workerData: object, timeoutMs: number) {
  return new Promise<WorkerReply>((resolve) => {
    const worker = new Worker(join(process.cwd(), "server/templates/template-worker.mjs"), {
      workerData,
      resourceLimits: { maxOldGenerationSizeMb: WORKER_HEAP_MB },
      stdout: true,
      stderr: true,
    });
    let settled = false;
    const finish = (result: WorkerReply) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      // The slot is only released once the worker (and its memory) is gone.
      void worker.terminate().finally(() => resolve(result));
    };
    const timer = setTimeout(() => finish({ error: "unreadable" }), timeoutMs);
    worker.once("message", (result: WorkerReply) => finish(result));
    worker.once("error", (error: Error & { code?: string }) =>
      finish({ error: error.code === "ERR_WORKER_OUT_OF_MEMORY" ? "tooBig" : "unreadable" }),
    );
    worker.once("exit", () => finish({ error: "unreadable" }));
  });
}

/** Zip by content (not by extension), with word/document.xml and an acceptable real size. */
function zipCheck(bytes: Uint8Array): TemplateError | null {
  if (bytes.byteLength > MAX_FILE_BYTES) return "tooBig";
  const zip = [0x50, 0x4b, 0x03, 0x04].every((b, i) => bytes[i] === b);
  if (!zip || !zipEntries(bytes)?.some((e) => e.name === "word/document.xml")) return "type";
  const size = unzippedSize(bytes);
  if (size === null) return "unreadable";
  if (size > MAX_UNZIPPED_BYTES) return "tooBig";
  return null;
}

/** Checks an uploaded template: returns the .docx to store and the fields found. */
export async function inspectTemplate(
  bytes: Uint8Array,
  timeoutMs = TEMPLATE_TIMEOUT_MS,
): Promise<Inspected> {
  const bad = zipCheck(bytes);
  if (bad) return { ok: false, error: bad };
  const reply = await runWorker({ task: "inspect", bytes }, timeoutMs);
  if ("error" in reply) return { ok: false, error: reply.error, detail: reply.detail ?? null };
  return { ok: true, bytes: reply.bytes, fields: reply.fields ?? [] };
}

/** Fills in a stored template. null: could not (broken template, time, memory). */
export async function fillTemplate(
  bytes: Uint8Array,
  data: Record<TemplateField, string>,
  timeoutMs = TEMPLATE_TIMEOUT_MS,
): Promise<Uint8Array | null> {
  if (zipCheck(bytes)) return null;
  const reply = await runWorker({ task: "fill", bytes, data }, timeoutMs);
  return "error" in reply ? null : reply.bytes;
}

/** The fields the template lacks (notice in the panel). */
export const missingFields = (fields: readonly string[]) =>
  TEMPLATE_FIELDS.filter((f) => !fields.includes(f));
