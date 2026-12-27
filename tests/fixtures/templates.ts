import { Document, Footer, Header, Packer, Paragraph, TextRun } from "docx";
import PizZip from "pizzip";

// Minutes templates for the tests (fictitious texts): a .docx with fields in the body, header and
// footer, and broken or dangerous variants.

export async function templateDocx(
  body: (string | TextRun[])[] = ["Ata: {{titulo}}", "{{resumo}}"],
  options: { header?: string; footer?: string } = {},
) {
  const doc = new Document({
    sections: [
      {
        ...(options.header && {
          headers: { default: new Header({ children: [new Paragraph(options.header)] }) },
        }),
        ...(options.footer && {
          footers: { default: new Footer({ children: [new Paragraph(options.footer)] }) },
        }),
        children: body.map((p) =>
          typeof p === "string" ? new Paragraph(p) : new Paragraph({ children: p }),
        ),
      },
    ],
  });
  return new Uint8Array(await Packer.toBuffer(doc));
}

/** Changes a .docx: `edit` receives the open zip. */
export function alter(bytes: Uint8Array, edit: (zip: PizZip) => void) {
  const zip = new PizZip(bytes);
  edit(zip);
  return zip.generate({ type: "uint8array" });
}

const DOCX_MAIN = "wordprocessingml.document.main+xml";

/** The same template saved as a "Word template" (.dotx). */
export const asDotx = (bytes: Uint8Array) =>
  alter(bytes, (zip) => {
    const types = zip.file("[Content_Types].xml")!.asText();
    zip.file("[Content_Types].xml", types.replace(DOCX_MAIN, "wordprocessingml.template.main+xml"));
  });

/** The same template with macros (.docm). */
export const asDocm = (bytes: Uint8Array) =>
  alter(bytes, (zip) => {
    const types = zip.file("[Content_Types].xml")!.asText();
    zip.file(
      "[Content_Types].xml",
      types.replace(
        "application/vnd.openxmlformats-officedocument." + DOCX_MAIN,
        "application/vnd.ms-word.document.macroEnabled.main+xml",
      ),
    );
    zip.file("word/vbaProject.bin", "macros");
  });

/** With an embedded object. */
export const withEmbedded = (bytes: Uint8Array) =>
  alter(bytes, (zip) => zip.file("word/embeddings/oleObject1.bin", "objeto"));

/** With an image or other externally linked file (not a hyperlink). */
export const withExternal = (bytes: Uint8Array, type = "image") =>
  alter(bytes, (zip) => {
    const name = "word/_rels/document.xml.rels";
    const rels = zip.file(name)!.asText();
    zip.file(
      name,
      rels.replace(
        "</Relationships>",
        `<Relationship Id="rIdFora" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="https://exemplo.test/x" TargetMode="External"/></Relationships>`,
      ),
    );
  });

/** Adds a relationship, written exactly as given (to test single quotes and entities). */
export const withRelationship = (bytes: Uint8Array, relationship: string) =>
  alter(bytes, (zip) => {
    const name = "word/_rels/document.xml.rels";
    zip.file(
      name,
      zip.file(name)!.asText().replace("</Relationships>", `${relationship}</Relationships>`),
    );
  });

/** Adds Word XML at the end of the body (fields, revisions, comments). */
export const withBodyXml = (bytes: Uint8Array, xml: string) =>
  alter(bytes, (zip) => {
    const name = "word/document.xml";
    const doc = zip.file(name)!.asText();
    zip.file(
      name,
      doc.replace(/<w:sectPr[\s>]/, (m) => `${xml}${m}`),
    );
  });

/** The visible text of a .docx (body, headers and footers), with the line breaks. */
export function textOf(bytes: Uint8Array) {
  const zip = new PizZip(bytes);
  return Object.keys(zip.files)
    .filter((n) => /^word\/(document|header\d*|footer\d*)\.xml$/.test(n))
    .sort()
    .map((n) =>
      zip
        .file(n)!
        .asText()
        .replace(/<w:br\/>/g, "\n")
        .replace(/<\/w:p>/g, "\n")
        .replace(/<[^>]+>/g, "")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&amp;/g, "&"),
    )
    .join("\n");
}
