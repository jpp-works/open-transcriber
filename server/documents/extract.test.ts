import { describe, expect, it } from "vitest";
import {
  docx,
  imagePdf,
  passwordPdf,
  PROJECT_TEXT,
  textPdf,
  zip,
} from "@/tests/fixtures/documents";
import { extractDocumentText, MAX_FILE_BYTES, sniffKind, tidy } from "./extract";

// Project documents: only PDF with text and Word (.docx), by content.

describe("reading the text of project documents", () => {
  it("reads the text of a PDF with text", async () => {
    const result = await extractDocumentText(await textPdf());
    expect(result).toMatchObject({ ok: true, kind: "PDF" });
    expect(result.ok && result.text).toContain("Zefir 300");
  });

  it("rejects a PDF without text (scanned)", async () => {
    expect(await extractDocumentText(await imagePdf())).toEqual({ ok: false, error: "noText" });
  });

  it("rejects a PDF with a password", async () => {
    expect(await extractDocumentText(await passwordPdf())).toEqual({
      ok: false,
      error: "password",
    });
  });

  it("rejects a PDF with more than 200 pages", async () => {
    expect(await extractDocumentText(await textPdf("Página.", 201))).toEqual({
      ok: false,
      error: "tooManyPages",
    });
  });

  it("reads a Word file (.docx)", async () => {
    const result = await extractDocumentText(await docx([PROJECT_TEXT, "Segundo parágrafo."]));
    expect(result).toMatchObject({ ok: true, kind: "DOCX" });
    expect(result.ok && result.text).toBe(`${PROJECT_TEXT}\n\nSegundo parágrafo.`);
  });

  it("rejects an empty Word file", async () => {
    expect(await extractDocumentText(await docx([]))).toEqual({ ok: false, error: "noText" });
  });

  it("rejects a file that claims to be a PDF but is not", async () => {
    const fake = new TextEncoder().encode("Isto é texto com a extensão .pdf, não um PDF.");
    expect(await extractDocumentText(fake)).toEqual({ ok: false, error: "type" });
  });

  it("rejects a zip that is not a Word file", async () => {
    const other = zip([{ name: "foto.jpg", data: new Uint8Array([1, 2, 3]) }]);
    expect(sniffKind(other)).toBeNull();
    expect(await extractDocumentText(other)).toEqual({ ok: false, error: "type" });
  });

  it("rejects a Word file that grows too large when decompressed, even if it claims to be small", async () => {
    // 60 MB of compressed zeros (about 60 KB), declaring only 10 bytes.
    const bomb = zip([
      {
        name: "word/document.xml",
        data: new Uint8Array(60 * 1024 * 1024),
        declared: 10,
        deflate: true,
      },
    ]);
    expect(bomb.length).toBeLessThan(1024 * 1024);
    expect(await extractDocumentText(bomb)).toEqual({ ok: false, error: "tooBig" });
  });

  it("keeps at most 150,000 characters of text and says it was cut", async () => {
    const long = Array.from(
      { length: 4000 },
      (_, i) => `Parágrafo ${i} com algum texto do projeto.`,
    );
    const result = await extractDocumentText(await docx(long));
    expect(result).toMatchObject({ ok: true, truncated: true });
    expect(result.ok && result.text.length).toBe(150_000);
    expect(await extractDocumentText(await docx())).toMatchObject({ ok: true, truncated: false });
  });

  it("rejects files above 10 MB", async () => {
    const big = new Uint8Array(MAX_FILE_BYTES + 1);
    big.set(new TextEncoder().encode("%PDF-"));
    expect(await extractDocumentText(big)).toEqual({ ok: false, error: "tooBig" });
  });

  it("a file that takes too long is rejected", async () => {
    expect(await extractDocumentText(await textPdf(PROJECT_TEXT, 150), 1)).toEqual({
      ok: false,
      error: "unreadable",
    });
  });

  it("cleans up extra spaces and blank lines", () => {
    expect(tidy("  Olá \t mundo \r\n\r\n\r\n\nfim  ")).toBe("Olá mundo\n\nfim");
  });
});
