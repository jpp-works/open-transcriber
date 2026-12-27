import { describe, expect, it } from "vitest";
import type { CompanySettings } from "@/generated/prisma/client";
import { effectiveSettings } from "./defaults";

// The assistant's name and message until the admin changes them: in the company's language.

const PT_MESSAGE =
  "Informamos que a presente reunião está a ser gravada e transcrita para efeitos de registo. O resumo será partilhado com os participantes.";
const EN_MESSAGE =
  "Please note that this meeting is being recorded and transcribed for record-keeping. The summary will be shared with participants.";

describe("assistant defaults", () => {
  it("in a Portuguese-speaking company, the assistant joins with the message and name in Portuguese", () => {
    const settings = effectiveSettings({ name: "Empresa Exemplo", defaultLocale: "pt" }, null);
    expect(settings.botName).toBe("Notas · Empresa Exemplo");
    expect(settings.joinMessage).toBe(PT_MESSAGE);
  });

  it("in an English-speaking company, the assistant joins with the message and name in English", () => {
    const settings = effectiveSettings({ name: "Example Works", defaultLocale: "en" }, null);
    expect(settings.botName).toBe("Notes · Example Works");
    expect(settings.joinMessage).toBe(EN_MESSAGE);
  });

  it("what the admin saved beats the default, in any language", () => {
    const saved = { botName: "Atas · Exemplo", botJoinMessage: "Esta reunião é gravada." };
    for (const defaultLocale of ["pt", "en"]) {
      const settings = effectiveSettings(
        { name: "Empresa Exemplo", defaultLocale },
        saved as CompanySettings,
      );
      expect(settings.botName).toBe("Atas · Exemplo");
      expect(settings.joinMessage).toBe("Esta reunião é gravada.");
    }
  });
});
