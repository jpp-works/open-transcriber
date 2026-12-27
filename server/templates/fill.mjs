// Word minutes template: checking an uploaded template and filling it in. Plain JavaScript (not
// TypeScript) so it can run in a worker (template-worker.mjs), with limited memory and time. Only
// the 10 simple fields {{name}}: the library's loops, conditions and raw XML are rejected on
// upload.
import { createRequire } from "node:module";
import { cleanHidden, unsafeParts } from "./clean.mjs";

const require = createRequire(import.meta.url);
const PizZip = require("pizzip");
const Docxtemplater = require("docxtemplater");
const InspectModule = require("docxtemplater/js/inspect-module.js");
const { DOMParser } = require("@xmldom/xmldom");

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
];
const KNOWN = new Set(TEMPLATE_FIELDS);

const MAIN = "/word/document.xml";
const DOCX_MAIN =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml";
const DOTX_MAIN =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.template.main+xml";

/** The main part's content type, read from [Content_Types].xml. */
function mainContentType(types) {
  const doc = new DOMParser().parseFromString(types, "text/xml");
  const override = Array.from(doc.getElementsByTagNameNS("*", "Override")).find(
    (o) => o.getAttribute("PartName") === MAIN,
  );
  return override?.getAttribute("ContentType") ?? null;
}

function templater(zip, modules = []) {
  return new Docxtemplater(zip, {
    delimiters: { start: "{{", end: "}}" },
    paragraphLoop: false,
    linebreaks: true,
    // Nothing from the template goes to the console.
    errorLogging: false,
    modules,
    // "{{ resumo }}" (with spaces, as people often type it in Word) is the field "resumo".
    parser: (tag) => ({ get: (scope) => scope[tag.trim()] }),
    // An unknown field stays exactly as written.
    nullGetter: (part) => (part.module ? "" : `{{${part.value}}}`),
  });
}

/**
 * Checks an uploaded template. Returns { ok, bytes, fields } (bytes: the .docx to store, already
 * converted if it was a .dotx) or { error, detail? }.
 */
export function inspectTemplate(bytes) {
  let zip;
  try {
    zip = new PizZip(bytes);
  } catch {
    return { error: "unreadable" };
  }
  const typesFile = zip.file("[Content_Types].xml");
  if (!typesFile || !zip.file("word/document.xml")) return { error: "type" };
  const types = typesFile.asText();
  const main = mainContentType(types);
  if (main && /macroEnabled/i.test(main)) return { error: "macros" };
  if (main !== DOCX_MAIN && main !== DOTX_MAIN) return { error: "type" };
  const unsafe = unsafeParts(zip);
  if (unsafe) return { error: unsafe };
  // A "Word template" (.dotx) becomes a normal document.
  if (main === DOTX_MAIN) zip.file("[Content_Types].xml", types.replace(DOTX_MAIN, DOCX_MAIN));
  // What Word keeps hidden (author, comments, revisions) does not go into the minutes.
  cleanHidden(zip);
  // And again after cleaning: removing a revision may join two pieces of a field.
  const afterCleaning = unsafeParts(zip);
  if (afterCleaning) return { error: afterCleaning };

  const inspect = new InspectModule();
  try {
    templater(zip, [inspect]);
  } catch (error) {
    const first = error?.properties?.errors?.[0]?.properties ?? error?.properties;
    // An unclosed loop ({{#…}}) is a special field, not a broken tag.
    if (/loop/.test(first?.id ?? "") && first?.xtag) {
      return { error: "special", detail: `#${first.xtag}`.slice(0, 40) };
    }
    const where = String(first?.context ?? first?.xtag ?? "").trim();
    return { error: "malformed", detail: where ? where.slice(0, 40) : null };
  }
  const tags = inspect.getAllStructuredTags();
  const special = tags.find((t) => t.module);
  if (special)
    return { error: "special", detail: String(special.raw ?? special.value).slice(0, 40) };
  const fields = [...new Set(tags.map((t) => String(t.value).trim()).filter((v) => KNOWN.has(v)))];
  if (fields.length === 0) return { error: "noFields" };
  const out = zip.generate({ type: "uint8array", compression: "DEFLATE" });
  return { ok: true, bytes: out, fields: TEMPLATE_FIELDS.filter((f) => fields.includes(f)) };
}

/**
 * Fills in a checked template. `data` has one text per field (lines separated by "\n" become line
 * breaks). Everything goes in as plain text.
 */
export function fillTemplate(bytes, data) {
  const zip = new PizZip(bytes);
  const values = Object.fromEntries(
    TEMPLATE_FIELDS.map((f) => [f, typeof data[f] === "string" ? data[f] : ""]),
  );
  const doc = templater(zip);
  doc.render(values);
  return doc.getZip().generate({ type: "uint8array", compression: "DEFLATE" });
}
