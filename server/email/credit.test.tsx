import { writeFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { meetingSummaryEmail, type MeetingSummaryEmailData } from "./templates";

// Credit footer in the summary sharing emails: always on, discreet, in PT and EN, with
// "transcriber" linking to the landing page.

const data = (locale: "pt" | "en"): MeetingSummaryEmailData => ({
  meeting: "Revisão de proposta — cliente Norte",
  sharer: { name: "Marta Silva", email: "marta.silva@empresa-exemplo.test" },
  date: "seg, 9 nov 2026",
  platform: "Teams",
  paragraphs: ["A equipa reviu a proposta com o cliente Norte."],
  decisions: [
    { text: "A formação passa a um orçamento separado.", detail: "Marta Silva · 00:00:16" },
  ],
  tasks: [
    {
      text: "Enviar a proposta revista",
      owner: "Marta Silva",
      mentioned: null,
      due: "13 nov 2026",
    },
  ],
  transcript: null,
  creditUrl: `https://transcriber.example.test/${locale}`,
});

describe("credit footer", () => {
  it('in PT: "Resumo criado com transcriber", with the link to the landing page', async () => {
    const email = await meetingSummaryEmail("carla@cliente-norte.test", "pt", data("pt"));
    expect(email.html).toMatch(
      /Resumo criado com (<!-- -->)?<a href="https:\/\/transcriber\.example\.test\/pt"[^>]*>transcriber<\/a>/,
    );
    expect(email.text).toContain(
      "Resumo criado com transcriber: https://transcriber.example.test/pt",
    );
    // Below the line about replying to whoever shared it.
    expect(email.text!.indexOf("Pode responder")).toBeLessThan(
      email.text!.indexOf("Resumo criado"),
    );
    if (process.env.EMAIL_PREVIEW_DIR) {
      await writeFile(`${process.env.EMAIL_PREVIEW_DIR}/partilha-pt.html`, email.html ?? "");
    }
  });

  it("em EN: «Summary created with transcriber»", async () => {
    const email = await meetingSummaryEmail("carla@client-north.test", "en", data("en"));
    expect(email.html).toContain("Summary created with");
    expect(email.html).toContain('href="https://transcriber.example.test/en"');
    expect(email.text).toContain(
      "Summary created with transcriber: https://transcriber.example.test/en",
    );
    if (process.env.EMAIL_PREVIEW_DIR) {
      await writeFile(`${process.env.EMAIL_PREVIEW_DIR}/partilha-en.html`, email.html ?? "");
    }
  });
});
