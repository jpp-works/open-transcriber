import { TextRun } from "docx";
import PizZip from "pizzip";
import { describe, expect, it } from "vitest";
import {
  alter,
  asDocm,
  asDotx,
  templateDocx,
  textOf,
  withEmbedded,
  withExternal,
} from "@/tests/fixtures/templates";
import { zip } from "@/tests/fixtures/documents";
import { exampleTemplate } from "./example";
import {
  fillTemplate,
  inspectTemplate,
  missingFields,
  workerLoad,
  type TemplateField,
} from "./template";

// Minutes template: checked on upload and filled in on export.

const DATA: Record<TemplateField, string> = {
  titulo: "Revisão de proposta",
  data: "12 de novembro de 2026",
  hora: "15:00 – 16:00",
  projeto: "2026-014 · Projeto Aurora",
  cliente: "Cliente Norte",
  participantes: "Marta Silva\nCarla Nunes",
  resumo: "Primeiro tema.\n\nSegundo tema.",
  decisoes: "1. A formação fica separada. (Marta Silva · 00:00:30)",
  tarefas: "Enviar o orçamento — Joana Faria · 18 dez",
  notas: "Confirmar a data com o cliente.",
};

const ALL = Object.keys(DATA).map((f) => `{{${f}}}`);

describe("checking the uploaded template", () => {
  it("accepts a .docx with fields and says which it found", async () => {
    const result = await inspectTemplate(await templateDocx(["{{titulo}}", "{{resumo}}"]));
    expect(result).toMatchObject({ ok: true, fields: ["titulo", "resumo"] });
    if (result.ok) expect(missingFields(result.fields)).toContain("tarefas");
  });

  it("finds a field split by Word and those in the header and footer", async () => {
    const bytes = await templateDocx(
      [[new TextRun("{{tit"), new TextRun({ text: "ulo}}", bold: true })]],
      { header: "{{projeto}}", footer: "{{cliente}}" },
    );
    expect(await inspectTemplate(bytes)).toMatchObject({
      ok: true,
      fields: ["titulo", "projeto", "cliente"],
    });
  });

  it('converts a "Word template" (.dotx) into a normal document', async () => {
    const result = await inspectTemplate(asDotx(await templateDocx()));
    expect(result.ok).toBe(true);
    if (result.ok) {
      const types = new PizZip(result.bytes).file("[Content_Types].xml")!.asText();
      expect(types).toContain("wordprocessingml.document.main+xml");
    }
  });

  it("rejects Word files with macros, embedded objects and externally linked files", async () => {
    const base = await templateDocx();
    expect(await inspectTemplate(asDocm(base))).toMatchObject({ ok: false, error: "macros" });
    expect(await inspectTemplate(withEmbedded(base))).toMatchObject({
      ok: false,
      error: "embedded",
    });
    expect(await inspectTemplate(withExternal(base))).toMatchObject({
      ok: false,
      error: "external",
    });
    expect(await inspectTemplate(withExternal(base, "attachedTemplate"))).toMatchObject({
      ok: false,
      error: "external",
    });
  });

  it("accepts normal hyperlinks", async () => {
    expect((await inspectTemplate(withExternal(await templateDocx(), "hyperlink"))).ok).toBe(true);
  });

  it("rejects a template without any known field", async () => {
    expect(await inspectTemplate(await templateDocx(["Ata da reunião", "{{outro}}"]))).toEqual({
      ok: false,
      error: "noFields",
      detail: null,
    });
  });

  it("rejects special fields (loops, conditions, raw XML) and badly closed tags", async () => {
    const cases: [string, string][] = [
      ["{{#tarefas}}x{{/tarefas}}", "#tarefas"],
      ["{{^notas}}sem{{/notas}}", "^notas"],
      ["{{@resumo}}", "@resumo"],
      ["{{#tarefas}} sem fim", "#tarefas"],
    ];
    for (const [special, detail] of cases) {
      expect(await inspectTemplate(await templateDocx(["{{titulo}}", special]))).toEqual({
        ok: false,
        error: "special",
        detail,
      });
    }
    expect(await inspectTemplate(await templateDocx(["{{titulo", "{{resumo}}"]))).toEqual({
      ok: false,
      error: "malformed",
      detail: "{{titulo",
    });
    expect(await inspectTemplate(await templateDocx(["fim }} solto", "{{resumo}}"]))).toMatchObject(
      {
        ok: false,
        error: "malformed",
      },
    );
  });

  it("rejects what is not Word, a zip bomb and a file above 10 MB", async () => {
    expect(await inspectTemplate(new TextEncoder().encode("%PDF-1.4 falso"))).toMatchObject({
      ok: false,
      error: "type",
    });
    expect(
      await inspectTemplate(zip([{ name: "outro.xml", data: new Uint8Array(10) }])),
    ).toMatchObject({ ok: false, error: "type" });
    const bomb = zip([
      {
        name: "word/document.xml",
        data: new Uint8Array(60 * 1024 * 1024),
        deflate: true,
        declared: 10,
      },
    ]);
    expect(await inspectTemplate(bomb)).toMatchObject({ ok: false, error: "tooBig" });
    expect(await inspectTemplate(new Uint8Array(11 * 1024 * 1024))).toMatchObject({
      ok: false,
      error: "tooBig",
    });
  });

  it("a template that takes too long is stopped", async () => {
    expect(await inspectTemplate(await templateDocx(ALL), 1)).toMatchObject({
      ok: false,
      error: "unreadable",
    });
  });
});

describe("example template", () => {
  it("passes the check, with the 10 fields, in PT and EN", async () => {
    for (const locale of ["pt", "en"] as const) {
      const example = await exampleTemplate(locale);
      const result = await inspectTemplate(example.bytes);
      expect(result).toMatchObject({ ok: true });
      if (result.ok) expect(missingFields(result.fields)).toEqual([]);
    }
    expect(textOf((await exampleTemplate("en")).bytes)).toContain("Meeting minutes");
  });
});

describe("filling in the template", () => {
  it("fills every field, in the body, header and footer", async () => {
    const bytes = await templateDocx(ALL, { header: "{{projeto}}", footer: "{{cliente}}" });
    const filled = await fillTemplate(bytes, DATA);
    const text = textOf(filled!);
    for (const value of Object.values(DATA)) {
      for (const line of value.split("\n").filter(Boolean)) expect(text).toContain(line);
    }
    expect(text).not.toMatch(/\{\{(titulo|resumo|projeto|cliente)\}\}/);
    // Header and footer, each in its own file.
    const zip = new PizZip(filled!);
    const part = (re: RegExp) =>
      Object.keys(zip.files)
        .filter((n) => re.test(n))
        .map((n) => zip.file(n)!.asText())
        .join("");
    expect(part(/^word\/header\d*\.xml$/)).toContain("2026-014 · Projeto Aurora");
    expect(part(/^word\/footer\d*\.xml$/)).toContain("Cliente Norte");
  });

  it("a field with spaces, {{ resumo }}, is filled too", async () => {
    const bytes = await templateDocx(["[{{ resumo }}]"]);
    expect(await inspectTemplate(bytes)).toMatchObject({ ok: true, fields: ["resumo"] });
    expect(textOf((await fillTemplate(bytes, DATA))!)).toContain("[Primeiro tema.");
  });

  it("a field split by Word is filled; an unknown one stays as it is", async () => {
    const bytes = await templateDocx([
      [new TextRun("Título: {{tit"), new TextRun({ text: "ulo}}", bold: true })],
      "{{assinatura}}",
    ]);
    const text = textOf((await fillTemplate(bytes, DATA))!);
    expect(text).toContain("Título: Revisão de proposta");
    expect(text).toContain("{{assinatura}}");
  });

  it("the summary text goes in literally, even with < & and tags", async () => {
    const filled = await fillTemplate(await templateDocx(["{{resumo}}"]), {
      ...DATA,
      resumo: "Custo < 5 000 € & prazo {{titulo}} <w:t>x</w:t>",
    });
    expect(textOf(filled!)).toContain("Custo < 5 000 € & prazo {{titulo}} <w:t>x</w:t>");
  });

  it("the lines of a field come out on separate lines", async () => {
    const filled = await fillTemplate(await templateDocx(["{{participantes}}"]), DATA);
    expect(textOf(filled!)).toContain("Marta Silva\nCarla Nunes");
  });

  it("empty fields stay empty", async () => {
    const empty = Object.fromEntries(Object.keys(DATA).map((f) => [f, ""])) as typeof DATA;
    const filled = await fillTemplate(await templateDocx(["[{{notas}}]", "[{{cliente}}]"]), empty);
    expect(textOf(filled!)).toContain("[]\n[]");
  });

  it("the rejection of a special field says which one it is", async () => {
    expect(await inspectTemplate(await templateDocx(["{{titulo}}", "{{@resumo}}"]))).toMatchObject({
      ok: false,
      detail: expect.stringContaining("resumo"),
    });
  });

  it("a broken template cannot be filled", async () => {
    const broken = alter(await templateDocx(), (z) => z.file("word/document.xml", "<w:document"));
    expect(await fillTemplate(broken, DATA)).toBeNull();
  });
});

describe("limit on simultaneous reads", () => {
  it("at most 2 run at the same time; the others wait and all finish", async () => {
    const bytes = await templateDocx(ALL);
    let most = 0;
    let queued = 0;
    const timer = setInterval(() => {
      most = Math.max(most, workerLoad().running);
      queued = Math.max(queued, workerLoad().waiting);
    }, 1);
    const results = await Promise.all(Array.from({ length: 5 }, () => inspectTemplate(bytes)));
    clearInterval(timer);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(most).toBeGreaterThan(0);
    expect(most).toBeLessThanOrEqual(2);
    // Some really did wait for their turn.
    expect(queued).toBeGreaterThan(0);
    expect(workerLoad()).toEqual({ running: 0, waiting: 0 });
  });
});
