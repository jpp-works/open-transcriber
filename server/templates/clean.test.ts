import PizZip from "pizzip";
import { describe, expect, it } from "vitest";
import {
  alter,
  templateDocx,
  textOf,
  withBodyXml,
  withRelationship,
} from "@/tests/fixtures/templates";
import { fillTemplate, inspectTemplate } from "./template";

// Minutes template: what is rejected for bringing in outside things, and what is cleaned because it
// would go hidden into every set of minutes.

const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const run = (instr: string) =>
  `<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve">${instr}</w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>`;

const errorOf = async (bytes: Uint8Array) => {
  const result = await inspectTemplate(bytes);
  return result.ok ? "ok" : result.error;
};

describe("rejecting what fetches outside things", () => {
  it("external links written with single quotes or entities are rejected too", async () => {
    const base = await templateDocx();
    expect(
      await errorOf(
        withRelationship(
          base,
          `<Relationship Id='rX' Type='${REL}/attachedTemplate' Target='https://exemplo.test/m.dotm' TargetMode='External'/>`,
        ),
      ),
    ).toBe("external");
    expect(
      await errorOf(
        withRelationship(
          base,
          `<Relationship Id="rX" Type="${REL}/image" Target="https://exemplo.test/x.png" TargetMode="&#69;xternal"/>`,
        ),
      ),
    ).toBe("external");
  });

  it("embedded objects and content in another format (altChunk) are rejected", async () => {
    const base = await templateDocx();
    expect(
      await errorOf(
        withRelationship(
          base,
          `<Relationship Id='rX' Type='${REL}/oleObject' Target='embeddings/o.bin'/>`,
        ),
      ),
    ).toBe("embedded");
    expect(
      await errorOf(
        withRelationship(
          base,
          `<Relationship Id="rX" Type="${REL}/aFChunk" Target="afchunk.htm"/>`,
        ),
      ),
    ).toBe("embedded");
  });

  it("Word fields that run programs or go to the internet are rejected, even when split", async () => {
    const base = await templateDocx();
    expect(
      await errorOf(withBodyXml(base, run('DDEAUTO c:\\\\windows\\\\cmd.exe "/c calc"'))),
    ).toBe("fields");
    expect(
      await errorOf(withBodyXml(base, run('INCLUDEPICTURE "https://exemplo.test/x.png" \\\\d'))),
    ).toBe("fields");
    // Split into two text runs.
    const split = `<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText>DD</w:instrText></w:r><w:r><w:instrText>EAUTO x</w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>`;
    expect(await errorOf(withBodyXml(base, split))).toBe("fields");
    const simple = `<w:p><w:fldSimple w:instr='INCLUDETEXT "https://exemplo.test/t.docx"'><w:r><w:t>x</w:t></w:r></w:fldSimple></w:p>`;
    expect(await errorOf(withBodyXml(base, simple))).toBe("fields");
  });

  it("normal fields, such as hyperlinks and page numbers, stay", async () => {
    const base = await templateDocx();
    expect(await errorOf(withBodyXml(base, run('HYPERLINK "https://exemplo.test"')))).toBe("ok");
    expect(await errorOf(withBodyXml(base, run("PAGE")))).toBe("ok");
  });

  it("only the field name counts: a hyperlink with /link/ or /import in the URL is accepted", async () => {
    const base = await templateDocx();
    expect(await errorOf(withBodyXml(base, run('HYPERLINK "https://exemplo.test/link/a"')))).toBe(
      "ok",
    );
    expect(
      await errorOf(withBodyXml(base, run('HYPERLINK "https://exemplo.test/import-dados"'))),
    ).toBe("ok");
    expect(await errorOf(withBodyXml(base, run("MERGEFIELD Link")))).toBe("ok");
  });

  it("a field split between two paragraphs is rejected", async () => {
    const base = await templateDocx();
    const xml = `<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText>INCL</w:instrText></w:r></w:p><w:p><w:r><w:instrText>UDETEXT "x"</w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>`;
    expect(await errorOf(withBodyXml(base, xml))).toBe("fields");
  });

  it("a field that only becomes dangerous after accepting the revisions is rejected", async () => {
    const base = await templateDocx();
    const xml = `<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText>INCL</w:instrText></w:r><w:del w:id="9" w:author="x"><w:r><w:instrText>ZZ</w:instrText></w:r></w:del><w:r><w:instrText>UDETEXT "https://exemplo.test"</w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>`;
    expect(await errorOf(withBodyXml(base, xml))).toBe("fields");
  });

  it("a dangerous field in a header is rejected too", async () => {
    const base = await templateDocx();
    const bytes = alter(base, (zip) => {
      zip.file(
        "word/header1.xml",
        `<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${run('INCLUDEPICTURE "https://exemplo.test/x.png"')}</w:hdr>`,
      );
    });
    expect(await errorOf(bytes)).toBe("fields");
  });
});

describe("cleaning what goes hidden", () => {
  it("in a table: the deleted row goes and the reviewer's name does not stay", async () => {
    const base = await templateDocx(["{{titulo}}", "{{resumo}}"]);
    const table = `<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Linha que fica</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:trPr><w:del w:id="5" w:author="Rui Revisor" w:date="2026-12-01T00:00:00Z"/></w:trPr><w:tc><w:p><w:r><w:t>Linha apagada</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:tcPr><w:cellIns w:id="6" w:author="Rui Revisor" w:date="2026-12-01T00:00:00Z"/></w:tcPr><w:p><w:r><w:t>Célula nova</w:t></w:r></w:p></w:tc></w:tr></w:tbl>`;
    const result = await inspectTemplate(withBodyXml(base, table));
    if (!result.ok) throw new Error(result.error);
    const doc = new PizZip(result.bytes).file("word/document.xml")!.asText();
    expect(doc).not.toContain("Rui Revisor");
    expect(doc).not.toContain("Linha apagada");
    expect(textOf(result.bytes)).toContain("Linha que fica");
    expect(textOf(result.bytes)).toContain("Célula nova");
  });

  it("custom properties (SharePoint names and emails) are removed", async () => {
    const base = await templateDocx(["{{titulo}}"]);
    const bytes = alter(base, (zip) => {
      zip.file(
        "docProps/custom.xml",
        `<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="2" name="Dono"><vt:lpwstr>ana.revisora@exemplo.test</vt:lpwstr></property></Properties>`,
      );
      const rels = zip.file("_rels/.rels")!.asText();
      zip.file(
        "_rels/.rels",
        rels.replace(
          "</Relationships>",
          `<Relationship Id="rCu" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties" Target="docProps/custom.xml"/></Relationships>`,
        ),
      );
      const types = zip.file("[Content_Types].xml")!.asText();
      zip.file(
        "[Content_Types].xml",
        types.replace(
          "</Types>",
          `<Override PartName="/docProps/custom.xml" ContentType="application/vnd.openxmlformats-officedocument.custom-properties+xml"/></Types>`,
        ),
      );
    });
    const result = await inspectTemplate(bytes);
    if (!result.ok) throw new Error(result.error);
    const zip = new PizZip(result.bytes);
    expect(zip.file("docProps/custom.xml")).toBeNull();
    expect(zip.file("_rels/.rels")!.asText()).not.toContain("custom.xml");
    expect(zip.file("[Content_Types].xml")!.asText()).not.toContain("custom.xml");
  });

  it("text on the same line as a comment mark stays; glossary comments go", async () => {
    let bytes: Uint8Array = await templateDocx(["{{titulo}}", "{{resumo}}"]);
    bytes = withBodyXml(
      bytes,
      `<w:p><w:r><w:t>Texto junto</w:t><w:commentReference w:id="0"/></w:r></w:p>`,
    );
    bytes = alter(bytes, (zip) => {
      zip.file(
        "word/glossary/comments.xml",
        `<w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:comment w:id="0" w:author="Ana Revisora"><w:p><w:r><w:t>Nota escondida</w:t></w:r></w:p></w:comment></w:comments>`,
      );
    });
    const result = await inspectTemplate(bytes);
    if (!result.ok) throw new Error(result.error);
    expect(textOf(result.bytes)).toContain("Texto junto");
    expect(new PizZip(result.bytes).file("word/glossary/comments.xml")).toBeNull();
  });

  it("removes the author, comments and reviewers, and accepts the revisions", async () => {
    let bytes: Uint8Array = await templateDocx(["{{titulo}}", "{{resumo}}"]);
    bytes = withBodyXml(
      bytes,
      `<w:p><w:commentRangeStart w:id="0"/><w:r><w:t>Antes </w:t></w:r><w:ins w:id="1" w:author="Ana Revisora" w:date="2026-12-01T00:00:00Z"><w:r><w:t>inserido</w:t></w:r></w:ins><w:del w:id="2" w:author="Ana Revisora" w:date="2026-12-01T00:00:00Z"><w:r><w:delText>apagado</w:delText></w:r></w:del><w:commentRangeEnd w:id="0"/><w:r><w:commentReference w:id="0"/></w:r></w:p>`,
    );
    bytes = alter(bytes, (zip) => {
      zip.file(
        "word/comments.xml",
        `<w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:comment w:id="0" w:author="Ana Revisora"><w:p><w:r><w:t>Comentário interno</w:t></w:r></w:p></w:comment></w:comments>`,
      );
      zip.file(
        "word/people.xml",
        `<w15:people xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml"><w15:person w15:author="Ana Revisora"/></w15:people>`,
      );
      const rels = "word/_rels/document.xml.rels";
      zip.file(
        rels,
        zip
          .file(rels)!
          .asText()
          .replace(
            "</Relationships>",
            `<Relationship Id="rC" Type="${REL}/comments" Target="comments.xml"/></Relationships>`,
          ),
      );
      const types = "[Content_Types].xml";
      zip.file(
        types,
        zip
          .file(types)!
          .asText()
          .replace(
            "</Types>",
            `<Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/></Types>`,
          ),
      );
      const core = zip.file("docProps/core.xml")!.asText();
      zip.file(
        "docProps/core.xml",
        core.replace(
          /<dc:creator>[^<]*<\/dc:creator>|<dc:creator\/>/,
          "<dc:creator>Ana Revisora</dc:creator>",
        ),
      );
    });

    // The author really was there before cleaning.
    expect(new PizZip(bytes).file("docProps/core.xml")!.asText()).toContain("Ana Revisora");
    const result = await inspectTemplate(bytes);
    if (!result.ok) throw new Error(result.error);
    const zip = new PizZip(result.bytes);
    const everything = Object.keys(zip.files)
      .filter((n) => !zip.files[n]!.dir)
      .map((n) => zip.file(n)!.asText())
      .join("\n");
    expect(everything).not.toContain("Ana Revisora");
    expect(everything).not.toContain("Comentário interno");
    expect(everything).not.toContain("apagado");
    expect(zip.file("word/comments.xml")).toBeNull();
    expect(zip.file("word/people.xml")).toBeNull();
    expect(zip.file("word/_rels/document.xml.rels")!.asText()).not.toContain("comments.xml");
    expect(textOf(result.bytes)).toContain("Antes inserido");

    // The cleaned template can still be filled in.
    const filled = await fillTemplate(result.bytes, {
      titulo: "Revisão",
      data: "",
      hora: "",
      projeto: "",
      cliente: "",
      participantes: "",
      resumo: "Texto do resumo.",
      decisoes: "",
      tarefas: "",
      notas: "",
    });
    expect(textOf(filled!)).toContain("Texto do resumo.");
  });
});
