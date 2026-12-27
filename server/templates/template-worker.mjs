// Checks or fills in a minutes template in a separate worker (server/templates/template.ts), with
// limited memory and stopped at the maximum time. Receives { task, bytes, data? } and returns the
// result, or { error }. Never writes the template's content anywhere.
import { parentPort, workerData } from "node:worker_threads";
import { fillTemplate, inspectTemplate } from "./fill.mjs";

const { task, bytes, data } = workerData;

try {
  if (task === "inspect") {
    parentPort.postMessage(inspectTemplate(new Uint8Array(bytes)));
  } else {
    parentPort.postMessage({ ok: true, bytes: fillTemplate(new Uint8Array(bytes), data) });
  }
} catch {
  parentPort.postMessage({ error: "unreadable" });
}
