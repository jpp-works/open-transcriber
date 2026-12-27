// Reads the text of a PDF or Word file in a separate worker, with limited memory and stopped at the
// maximum time (server/documents/extract.ts). Receives { kind, bytes } and returns { text } or {
// error }. Never writes the document's text anywhere.
import { parentPort, workerData } from "node:worker_threads";

const { kind, bytes, maxPages } = workerData;

async function pdf() {
  const { extractText, getDocumentProxy } = await import("unpdf");
  let doc;
  try {
    doc = await getDocumentProxy(new Uint8Array(bytes));
  } catch (error) {
    return { error: error?.name === "PasswordException" ? "password" : "unreadable" };
  }
  try {
    if (doc.numPages > maxPages) return { error: "tooManyPages" };
    const { text } = await extractText(doc, { mergePages: true });
    return { text };
  } finally {
    await doc.destroy?.().catch(() => {});
  }
}

async function docx() {
  const { default: mammoth } = await import("mammoth");
  const { value } = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
  return { text: value };
}

try {
  parentPort.postMessage(kind === "PDF" ? await pdf() : await docx());
} catch {
  parentPort.postMessage({ error: "unreadable" });
}
