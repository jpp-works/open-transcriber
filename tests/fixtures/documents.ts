import { Document, Packer, Paragraph } from "docx";
import { deflateRawSync } from "node:zlib";
import PDFDocument from "pdfkit";

// Example files for the project document tests (fictitious texts).

function pdfBuffer(
  draw: (pdf: PDFKit.PDFDocument) => void,
  options: PDFKit.PDFDocumentOptions = {},
): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const pdf = new PDFDocument({ size: "A4", ...options });
    const chunks: Buffer[] = [];
    pdf.on("data", (c: Buffer) => chunks.push(c));
    pdf.on("end", () => resolve(new Uint8Array(Buffer.concat(chunks))));
    pdf.on("error", reject);
    draw(pdf);
    pdf.end();
  });
}

export const PROJECT_TEXT =
  "Projeto Aurora: instalação do analisador Zefir 300 no laboratório do Hospital Norte. " +
  "Caixas de amostras, calendário de testes e validação com a equipa da Norbio.";

export const textPdf = (text = PROJECT_TEXT, pages = 1) =>
  pdfBuffer((pdf) => {
    for (let i = 0; i < pages; i++) {
      if (i) pdf.addPage();
      pdf.text(text);
    }
  });

/** A "scan": only a drawing, no text. */
export const imagePdf = () =>
  pdfBuffer((pdf) => {
    pdf.rect(50, 50, 400, 300).fill("#888888");
  });

export const passwordPdf = () =>
  pdfBuffer((pdf) => pdf.text(PROJECT_TEXT), { userPassword: "segredo-teste", pdfVersion: "1.7" });

export const docx = async (paragraphs: string[] = [PROJECT_TEXT]) =>
  new Uint8Array(
    await Packer.toBuffer(
      new Document({ sections: [{ children: paragraphs.map((t) => new Paragraph(t)) }] }),
    ),
  );

/**
 * A minimal zip (no compression) with these entries; `declared` puts a false decompressed size in
 * the central directory (to simulate a zip that grows too much).
 */
export function zip(
  entries: { name: string; data: Uint8Array; declared?: number; deflate?: boolean }[],
) {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const raw = entry.data.length;
    const e = entry.deflate
      ? { ...entry, data: new Uint8Array(deflateRawSync(entry.data)) }
      : entry;
    const method = entry.deflate ? 8 : 0;
    const name = enc.encode(e.name);
    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(8, method, true);
    lv.setUint32(18, e.data.length, true);
    lv.setUint32(22, raw, true);
    lv.setUint16(26, name.length, true);
    local.set(name, 30);
    const c = new Uint8Array(46 + name.length);
    const cv = new DataView(c.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(10, method, true);
    cv.setUint32(20, e.data.length, true);
    cv.setUint32(24, e.declared ?? raw, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    c.set(name, 46);
    parts.push(local, e.data);
    central.push(c);
    offset += local.length + e.data.length;
  }
  const size = central.reduce((s, c) => s + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, size, true);
  ev.setUint32(16, offset, true);
  const all = [...parts, ...central, end];
  const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of all) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
