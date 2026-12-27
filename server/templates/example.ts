import "server-only";
import { AlignmentType, Document, Footer, HeadingLevel, Packer, Paragraph, TextRun } from "docx";
import { createTranslator } from "next-intl";
import type { AppLocale } from "@/i18n/routing";
import en from "@/messages/en.json";
import pt from "@/messages/pt.json";

// Example minutes template: a Word file with the 10 fields, for the team to adapt. The headings are
// in the downloader's language; the fields are always the same, in Portuguese.

export async function exampleTemplate(locale: AppLocale) {
  const t = createTranslator({
    locale,
    messages: locale === "en" ? en : pt,
    namespace: "TemplateExample",
  });
  const heading = (text: string) =>
    new Paragraph({ text, heading: HeadingLevel.HEADING_2, spacing: { before: 240 } });
  const line = (label: string, field: string) =>
    new Paragraph({
      children: [new TextRun({ text: `${label}: `, bold: true }), new TextRun(field)],
    });
  const doc = new Document({
    sections: [
      {
        footers: {
          default: new Footer({
            children: [new Paragraph({ alignment: AlignmentType.CENTER, text: "{{projeto}}" })],
          }),
        },
        children: [
          new Paragraph({ text: t("title"), heading: HeadingLevel.TITLE }),
          new Paragraph({ text: "{{titulo}}", heading: HeadingLevel.HEADING_1 }),
          line(t("date"), "{{data}}"),
          line(t("time"), "{{hora}}"),
          line(t("project"), "{{projeto}}"),
          line(t("client"), "{{cliente}}"),
          heading(t("participants")),
          new Paragraph("{{participantes}}"),
          heading(t("summary")),
          new Paragraph("{{resumo}}"),
          heading(t("decisions")),
          new Paragraph("{{decisoes}}"),
          heading(t("tasks")),
          new Paragraph("{{tarefas}}"),
          heading(t("notes")),
          new Paragraph("{{notas}}"),
        ],
      },
    ],
  });
  return {
    bytes: new Uint8Array(await Packer.toBuffer(doc)),
    fileName: `${t("fileName")}.docx`,
  };
}
