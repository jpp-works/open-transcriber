// Minutes template: what is rejected and what is cleaned on upload. The XML is read with a real
// parser (not regular expressions), so single quotes, entities and prefixes cannot slip through.
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { DOMParser, XMLSerializer } = require("@xmldom/xmldom");

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const parse = (text) => new DOMParser().parseFromString(text, "text/xml");
const serialize = (doc) => new XMLSerializer().serializeToString(doc);
const byName = (doc, name) => Array.from(doc.getElementsByTagNameNS("*", name));
const attr = (el, name) => {
  for (const a of Array.from(el.attributes ?? [])) {
    if (a.localName === name || a.name === name) return a.value;
  }
  return null;
};
const elements = (node) => Array.from(node.childNodes ?? []).filter((c) => c.nodeType === 1);

/** Relationship types that bring content from another program or file. */
const EMBEDDED_TYPES = /\/(oleObject|package|control|aFChunk|subDocument)$/i;
/** Word fields that fetch outside things or run programs (by field name). */
const DANGEROUS_FIELDS = new Set([
  "DDE",
  "DDEAUTO",
  "INCLUDETEXT",
  "INCLUDEPICTURE",
  "INCLUDE",
  "LINK",
  "IMPORT",
]);
/** A field's name is the first word of the instruction (HYPERLINK "…/link/…" is HYPERLINK). */
const fieldName = (instr) =>
  instr
    .trim()
    .split(/[\s\\"]/)[0]
    .toUpperCase();
const dangerous = (field) => field.built || DANGEROUS_FIELDS.has(fieldName(field.instr));

/**
 * The fields of a part, in document order: each `fldChar begin` opens a field (they may be nested
 * and span paragraphs) and the instruction text is joined up to `separate` or `end`. true if any
 * is dangerous, or if a field's name is built by another field (e.g. { {QUOTE "INCLUDE"}PICTURE …
 * }).
 */
function hasDangerousField(doc) {
  const stack = [];
  const walk = (node) => {
    for (const child of elements(node)) {
      const own = child.namespaceURI === W;
      if (own && child.localName === "fldChar") {
        const kind = attr(child, "fldCharType");
        if (kind === "begin") {
          const parent = stack.at(-1);
          // A field inside another's instruction, before that one has a name.
          if (parent?.reading && !parent.instr.trim()) parent.built = true;
          stack.push({ instr: "", reading: true, built: false });
        } else if (kind === "separate" || kind === "end") {
          const field = stack.at(-1);
          if (field?.reading) {
            field.reading = false;
            if (dangerous(field)) return true;
          }
          if (kind === "end") stack.pop();
        }
      } else if (own && child.localName === "instrText") {
        const field = stack.at(-1);
        if (field?.reading) field.instr += child.textContent ?? "";
      } else if (own && child.localName === "fldSimple") {
        if (DANGEROUS_FIELDS.has(fieldName(attr(child, "instr") ?? ""))) return true;
        if (walk(child)) return true;
      } else if (walk(child)) {
        return true;
      }
    }
    return false;
  };
  if (walk(doc)) return true;
  // A field left unclosed counts for what was read.
  return stack.some((field) => field.reading && dangerous(field));
}

/** XML parts of the document (body, headers, footers, notes, glossary). */
const wordParts = (zip) =>
  Object.keys(zip.files).filter((n) => /^word\/.+\.xml$/i.test(n) && !zip.files[n].dir);

/**
 * Macros, embedded objects, outside links (hyperlinks stay) and dangerous fields. Returns the
 * error, or null.
 */
export function unsafeParts(zip) {
  const names = Object.keys(zip.files);
  if (names.some((n) => /(^|\/)vbaProject\.bin$/i.test(n) || /vbaData\.xml$/i.test(n))) {
    return "macros";
  }
  if (names.some((n) => /^word\/(embeddings|activeX)\//i.test(n))) return "embedded";
  for (const name of names.filter((n) => /\.rels$/i.test(n))) {
    const doc = parse(zip.file(name)?.asText() ?? "");
    for (const rel of byName(doc, "Relationship")) {
      const type = attr(rel, "Type") ?? "";
      if (EMBEDDED_TYPES.test(type)) return "embedded";
      const external = /^external$/i.test((attr(rel, "TargetMode") ?? "").trim());
      if (external && !/\/hyperlink$/i.test(type)) return "external";
    }
  }
  for (const name of wordParts(zip)) {
    if (hasDangerousField(parse(zip.file(name).asText()))) return "fields";
  }
  return null;
}

/** Revisions: what was deleted goes; what was inserted stays as normal text. */
const REMOVE = ["del", "moveFrom", "commentRangeStart", "commentRangeEnd", "commentReference"];
const REMOVE_CHANGES =
  /^(rPrChange|pPrChange|sectPrChange|tblPrChange|tblPrExChange|trPrChange|tcPrChange|tblGridChange|numberingChange|moveFromRangeStart|moveFromRangeEnd|moveToRangeStart|moveToRangeEnd|cellIns|cellDel|cellMerge|customXml(Ins|Del|MoveFrom|MoveTo)Range(Start|End))$/;
const UNWRAP = ["ins", "moveTo"];

function cleanPart(text) {
  const doc = parse(text);
  // A table row deleted in a revision goes entirely (as when accepting it in Word).
  for (const tr of byName(doc, "tr")) {
    const trPr = elements(tr).find((c) => c.localName === "trPr");
    if (trPr && elements(trPr).some((c) => c.localName === "del")) {
      tr.parentNode?.removeChild(tr);
    }
  }
  for (const name of REMOVE) {
    for (const el of byName(doc, name)) {
      if (el.namespaceURI !== W) continue;
      const parent = el.parentNode;
      parent?.removeChild(el);
      // A comment reference usually has a text run of its own: if it becomes empty, it goes.
      if (name === "commentReference" && parent?.localName === "r") {
        if (elements(parent).every((c) => c.localName === "rPr")) {
          parent.parentNode?.removeChild(parent);
        }
      }
    }
  }
  for (const el of Array.from(doc.getElementsByTagNameNS(W, "*"))) {
    if (REMOVE_CHANGES.test(el.localName)) el.parentNode?.removeChild(el);
  }
  for (const name of UNWRAP) {
    for (const el of byName(doc, name)) {
      if (el.namespaceURI !== W || !el.parentNode) continue;
      while (el.firstChild) el.parentNode.insertBefore(el.firstChild, el);
      el.parentNode.removeChild(el);
    }
  }
  return serialize(doc);
}

const COMMENT_PARTS = /^word\/(glossary\/)?(comments\w*|people)\.xml$/i;
const COMMENT_RELS = /\/(comments|commentsExtended|commentsIds|commentsExtensible|people)$/i;

/**
 * Removes from the template what Word keeps hidden and would go into every set of minutes: author
 * and "modified by", company and manager, custom properties, comments, the reviewers list and the
 * revisions (accepted).
 */
export function cleanHidden(zip) {
  // Comments and reviewers: the parts, the relationships and the content types.
  const removed = Object.keys(zip.files).filter((n) => COMMENT_PARTS.test(n));
  for (const name of removed) zip.remove(name);
  for (const name of Object.keys(zip.files).filter((n) => /^word\/.*\.rels$/i.test(n))) {
    const doc = parse(zip.file(name).asText());
    for (const rel of byName(doc, "Relationship")) {
      if (COMMENT_RELS.test(attr(rel, "Type") ?? "")) rel.parentNode.removeChild(rel);
    }
    zip.file(name, serialize(doc));
  }
  const types = zip.file("[Content_Types].xml");
  if (types) {
    const doc = parse(types.asText());
    for (const o of byName(doc, "Override")) {
      const part = (attr(o, "PartName") ?? "").replace(/^\//, "");
      if (removed.includes(part)) o.parentNode.removeChild(o);
    }
    zip.file("[Content_Types].xml", serialize(doc));
  }
  for (const name of wordParts(zip)) zip.file(name, cleanPart(zip.file(name).asText()));
  // Document properties.
  const blank = (part, names) => {
    const file = zip.file(part);
    if (!file) return;
    const doc = parse(file.asText());
    for (const name of names) for (const el of byName(doc, name)) el.textContent = "";
    zip.file(part, serialize(doc));
  };
  blank("docProps/core.xml", ["creator", "lastModifiedBy", "description", "keywords", "subject"]);
  blank("docProps/app.xml", ["Company", "Manager"]);
  // Custom properties (templates from SharePoint carry names and emails in them): they go, with
  // their relationship and type.
  if (zip.file("docProps/custom.xml")) {
    zip.remove("docProps/custom.xml");
    const root = zip.file("_rels/.rels");
    if (root) {
      const doc = parse(root.asText());
      for (const rel of byName(doc, "Relationship")) {
        if (/\/custom-properties$/i.test(attr(rel, "Type") ?? "")) rel.parentNode.removeChild(rel);
      }
      zip.file("_rels/.rels", serialize(doc));
    }
    const typesFile = zip.file("[Content_Types].xml");
    if (typesFile) {
      const doc = parse(typesFile.asText());
      for (const o of byName(doc, "Override")) {
        if (/^\/?docProps\/custom\.xml$/i.test(attr(o, "PartName") ?? ""))
          o.parentNode.removeChild(o);
      }
      zip.file("[Content_Types].xml", serialize(doc));
    }
  }
}
