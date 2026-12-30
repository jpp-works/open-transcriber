import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import en from "@/messages/en.json";
import pt from "@/messages/pt.json";
import type { ProjectSharing } from "@/server/data/projects";
import { ProjectHelp } from "./project-select";

// The sentences below the project selector: only those that apply, in Portuguese and English.

const NOTHING = { manager: false, colleagues: false, externals: false, transcript: false };

const html = (sharing: Partial<ProjectSharing> | null, locale: "pt" | "en" = "pt") =>
  renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={locale === "pt" ? pt : en} timeZone="UTC">
      <ProjectHelp
        id="p"
        value={sharing ? "a" : ""}
        sharing={{ a: { ...NOTHING, ...sharing }, outro: { ...NOTHING, externals: true } }}
      />
    </NextIntlClientProvider>,
  );
const text = (...args: Parameters<typeof html>) =>
  html(...args)
    .replace(/<[^>]+>/g, "")
    .replaceAll("&#x27;", "'");

describe("notice when choosing the project", () => {
  it("no project: the summary does not use the context", () => {
    expect(text(null)).toBe("Sem projeto, o resumo não usa o contexto do projeto.");
  });

  it("PM only, colleagues only, external only, or both", () => {
    const start = "Quando o resumo ficar pronto, a partilha automática deste projeto pode enviar";
    expect(text({ manager: true })).toBe(
      "Quem é project manager deste projeto pode ver, editar e partilhar a reunião.",
    );
    expect(text({ colleagues: true })).toBe(`${start} a reunião a colegas.`);
    expect(text({ externals: true })).toBe(
      `${start} a reunião por email a participantes de fora da empresa.`,
    );
    expect(text({ colleagues: true, externals: true })).toBe(
      `${start} a reunião a colegas e, por email, a participantes de fora da empresa.`,
    );
  });

  it("the transcript is mentioned only when the rule includes it", () => {
    expect(text({ externals: true })).not.toContain("transcrição");
    expect(text({ externals: true, transcript: true })).toContain(
      "Pode incluir a transcrição completa.",
    );
  });

  it("a project with no PM and no rules shows nothing", () => {
    expect(text({})).toBe("");
    expect(html({})).toContain("hidden");
  });

  it("in English", () => {
    expect(
      text({ manager: true, colleagues: true, externals: true, transcript: true }, "en"),
    ).toContain(
      "The project manager of this project can view, edit and share the meeting. Once the summary " +
        "is ready, this project's automatic sharing may send the meeting to colleagues and, by email, to " +
        "participants outside the company.",
    );
  });
});
