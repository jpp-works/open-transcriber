import "server-only";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { inflateRawSync } from "node:zlib";

// Text of the project documents: PDF with text or Word (.docx). The type is checked by content,
// never by extension. Image-only (scanned) PDFs, password-protected ones, those with too many pages
// and Word files that grow too much when decompressed are rejected. Reading runs in a worker with
// limited memory, stopped at the maximum time (a heavy file does not block the app). Errors never
// carry the document's text (not even to the console).

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_PDF_PAGES = 200;
/** A .docx is a zip: how much it may take once decompressed. */
export const MAX_UNZIPPED_BYTES = 50 * 1024 * 1024;
/** Maximum time to read a file. */
export const EXTRACT_TIMEOUT_MS = 20_000;
/** The text stored for each document (at most, the same that goes to the AI). */
export const MAX_STORED_CHARS = 150_000;
/** Memory of the reading worker. */
const WORKER_HEAP_MB = 512;
/** Below this (without spaces) the PDF has no text: it is a scan. */
const MIN_TEXT_CHARS = 40;

export type DocumentKind = "PDF" | "DOCX";
export type ExtractError =
  "type" | "tooBig" | "noText" | "password" | "tooManyPages" | "unreadable";
export type Extracted =
  | { ok: true; kind: DocumentKind; text: string; truncated: boolean }
  | { ok: false; error: ExtractError };

const startsWith = (bytes: Uint8Array, signature: number[]) =>
  signature.every((b, i) => bytes[i] === b);

/** The type by content: PDF starts with "%PDF-"; .docx is a zip with word/document.xml. */
export function sniffKind(bytes: Uint8Array): DocumentKind | null {
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return "PDF";
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) {
    const entries = zipEntries(bytes);
    if (entries?.some((e) => e.name === "word/document.xml")) return "DOCX";
  }
  return null;
}

/**
 * The entries of a zip, read from the central directory (name and declared decompressed size).
 * null if the zip is broken.
 */
export function zipEntries(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // The end of the central directory is in the last 22 bytes (+ comment of up to 64 KB).
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) return null;
  const count = view.getUint16(end + 10, true);
  let offset = view.getUint32(end + 16, true);
  const entries: { name: string; size: number }[] = [];
  const decoder = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (offset + 46 > bytes.length || view.getUint32(offset, true) !== 0x02014b50) return null;
    const size = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    entries.push({ name, size });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

/**
 * The real size of a zip once decompressed, stopping as soon as it passes `limit` (does not trust
 * the sizes the file declares). null: broken zip or one with a compression method a .docx does not
 * use.
 */
export function unzippedSize(bytes: Uint8Array, limit = MAX_UNZIPPED_BYTES) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) return null;
  const count = view.getUint16(end + 10, true);
  let offset = view.getUint32(end + 16, true);
  let total = 0;
  for (let n = 0; n < count; n++) {
    if (offset + 46 > bytes.length || view.getUint32(offset, true) !== 0x02014b50) return null;
    const method = view.getUint16(offset + 10, true);
    const compressed = view.getUint32(offset + 20, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const local = view.getUint32(offset + 42, true);
    if (local + 30 > bytes.length || view.getUint32(local, true) !== 0x04034b50) return null;
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    if (start + compressed > bytes.length) return null;
    const data = bytes.subarray(start, start + compressed);
    if (method === 0) {
      total += data.length;
    } else if (method === 8) {
      try {
        total += inflateRawSync(data, { maxOutputLength: limit - total + 1 }).length;
      } catch (error) {
        // Passed the limit halfway: not worth continuing.
        if ((error as { code?: string }).code === "ERR_BUFFER_TOO_LARGE") return limit + 1;
        return null;
      }
    } else {
      return null;
    }
    if (total > limit) return total;
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return total;
}

/** Clean text: no extra spaces or consecutive blank lines. */
export function tidy(text: string) {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const visibleChars = (text: string) => text.replace(/\s/g, "").length;

type WorkerResult = { text: string } | { error: ExtractError };

/** Reads the text in a worker; stopped after `timeoutMs` or if it exceeds the memory. */
function readInWorker(kind: DocumentKind, bytes: Uint8Array, timeoutMs: number) {
  return new Promise<WorkerResult>((resolve) => {
    const worker = new Worker(join(process.cwd(), "server/documents/extract-worker.mjs"), {
      workerData: { kind, bytes, maxPages: MAX_PDF_PAGES },
      resourceLimits: { maxOldGenerationSizeMb: WORKER_HEAP_MB },
      stdout: true,
      stderr: true,
    });
    let settled = false;
    const finish = (result: WorkerResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      resolve(result);
    };
    const timer = setTimeout(() => finish({ error: "unreadable" }), timeoutMs);
    worker.once("message", (result: WorkerResult) => finish(result));
    worker.once("error", (error: Error & { code?: string }) =>
      finish({ error: error.code === "ERR_WORKER_OUT_OF_MEMORY" ? "tooBig" : "unreadable" }),
    );
    worker.once("exit", () => finish({ error: "unreadable" }));
  });
}

/** Reads the text of an uploaded file, with type, size, memory and time checked. */
export async function extractDocumentText(
  bytes: Uint8Array,
  timeoutMs = EXTRACT_TIMEOUT_MS,
): Promise<Extracted> {
  if (bytes.byteLength > MAX_FILE_BYTES) return { ok: false, error: "tooBig" };
  const kind = sniffKind(bytes);
  if (!kind) return { ok: false, error: "type" };
  if (kind === "DOCX") {
    const size = unzippedSize(bytes);
    if (size === null) return { ok: false, error: "unreadable" };
    if (size > MAX_UNZIPPED_BYTES) return { ok: false, error: "tooBig" };
  }
  const result = await readInWorker(kind, bytes, timeoutMs);
  if ("error" in result) return { ok: false, error: result.error };
  const clean = tidy(result.text);
  const minimum = kind === "PDF" ? MIN_TEXT_CHARS : 1;
  if (visibleChars(clean) < minimum) return { ok: false, error: "noText" };
  const truncated = clean.length > MAX_STORED_CHARS;
  return { ok: true, kind, text: truncated ? clean.slice(0, MAX_STORED_CHARS) : clean, truncated };
}
