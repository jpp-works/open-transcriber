import "server-only";
import {
  AlignmentType,
  Document,
  HeadingLevel,
  LevelFormat,
  Packer,
  Paragraph,
  TextRun,
} from "docx";
import PDFDocument from "pdfkit";
import type { ExportBlock, ExportDocument } from "./document";

// The exported document as Markdown, Word (.docx) and PDF. Plain like the app: title, meeting data
// in grey, sections with headings; the accent colour only on the section headings.

const PRIMARY = "182C54";
const MUTED = "5C626E";

export function toMarkdown(doc: ExportDocument): string {
  const lines = [`# ${doc.title}`, "", ...doc.meta.map((m) => `${m}  `), ""];
  for (const section of doc.sections) {
    lines.push(`## ${section.heading}`, "");
    let n = 0;
    for (const block of section.blocks) {
      if (block.kind === "paragraph") lines.push(block.text, "");
      if (block.kind === "numbered")
        lines.push(`${++n}. ${block.text}${block.detail ? ` _(${block.detail})_` : ""}`);
      if (block.kind === "bullet")
        lines.push(`- ${block.text}${block.detail ? ` _(${block.detail})_` : ""}`);
      if (block.kind === "line") lines.push(`**${block.label}:** ${block.text}  `);
    }
    if (section.blocks.at(-1)?.kind !== "paragraph") lines.push("");
  }
  return lines.join("\n").trimEnd() + "\n";
}

export async function toDocx(doc: ExportDocument): Promise<Buffer> {
  const children: Paragraph[] = [
    new Paragraph({
      heading: HeadingLevel.TITLE,
      children: [new TextRun({ text: doc.title, bold: true })],
    }),
    ...doc.meta.map(
      (m) =>
        new Paragraph({
          spacing: { after: 40 },
          children: [new TextRun({ text: m, color: MUTED, size: 20 })],
        }),
    ),
  ];
  for (const section of doc.sections) {
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_2,
        spacing: { before: 320, after: 120 },
        children: [new TextRun({ text: section.heading, bold: true, color: PRIMARY })],
      }),
    );
    for (const block of section.blocks) children.push(docxBlock(block));
  }
  const document = new Document({
    styles: { default: { document: { run: { font: "Calibri", size: 22 } } } },
    numbering: {
      config: [
        {
          reference: "decisions",
          levels: [
            { level: 0, format: LevelFormat.DECIMAL, text: "%1.", alignment: AlignmentType.START },
          ],
        },
      ],
    },
    sections: [{ children }],
  });
  return Packer.toBuffer(document);
}

function docxBlock(block: ExportBlock): Paragraph {
  const detail = (text?: string) =>
    text ? [new TextRun({ text: ` (${text})`, color: MUTED, size: 18 })] : [];
  switch (block.kind) {
    case "paragraph":
      return new Paragraph({ spacing: { after: 120 }, children: [new TextRun(block.text)] });
    case "numbered":
      return new Paragraph({
        numbering: { reference: "decisions", level: 0 },
        children: [new TextRun(block.text), ...detail(block.detail)],
      });
    case "bullet":
      return new Paragraph({
        bullet: { level: 0 },
        children: [new TextRun(block.text), ...detail(block.detail)],
      });
    case "line":
      return new Paragraph({
        spacing: { after: 80 },
        children: [
          new TextRun({ text: `${block.label}: `, bold: true, size: 20 }),
          new TextRun({ text: block.text, size: 20 }),
        ],
      });
  }
}

export function toPdf(doc: ExportDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const pdf = new PDFDocument({ size: "A4", margin: 56, info: { Title: doc.title } });
    const chunks: Buffer[] = [];
    pdf.on("data", (chunk: Buffer) => chunks.push(chunk));
    pdf.on("end", () => resolve(Buffer.concat(chunks)));
    pdf.on("error", reject);

    pdf.font("Helvetica-Bold").fontSize(18).fillColor("#14181F").text(doc.title);
    pdf.moveDown(0.4);
    pdf.font("Helvetica").fontSize(9.5).fillColor(`#${MUTED}`);
    for (const m of doc.meta) pdf.text(m);
    for (const section of doc.sections) {
      pdf.moveDown(1.2);
      pdf.font("Helvetica-Bold").fontSize(12.5).fillColor(`#${PRIMARY}`).text(section.heading);
      pdf.moveDown(0.4);
      let n = 0;
      for (const block of section.blocks) {
        pdf.font("Helvetica").fontSize(10.5).fillColor("#14181F");
        if (block.kind === "paragraph") {
          pdf.text(block.text, { paragraphGap: 6 });
        } else if (block.kind === "line") {
          pdf.font("Helvetica-Bold").fontSize(9.5).text(`${block.label}: `, { continued: true });
          pdf.font("Helvetica").text(block.text, { paragraphGap: 3 });
        } else {
          const prefix = block.kind === "numbered" ? `${++n}. ` : "• ";
          pdf.text(`${prefix}${block.text}`, { continued: !!block.detail, indent: 0 });
          if (block.detail) pdf.fontSize(9).fillColor(`#${MUTED}`).text(`  (${block.detail})`);
          pdf.moveDown(0.25);
        }
      }
    }
    pdf.end();
  });
}
