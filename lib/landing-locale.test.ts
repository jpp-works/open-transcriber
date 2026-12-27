import { describe, expect, it } from "vitest";
import { landingLocale } from "./landing-locale";

describe("landing page language", () => {
  it("a Portuguese browser opens in PT; English and other languages open in EN", () => {
    expect(landingLocale(undefined, "pt-PT,pt;q=0.9,en;q=0.8")).toBe("pt");
    expect(landingLocale(undefined, "pt-BR")).toBe("pt");
    expect(landingLocale(undefined, "en-US,en;q=0.9")).toBe("en");
    expect(landingLocale(undefined, "fr-FR,fr;q=0.9,pt;q=0.8")).toBe("en");
    expect(landingLocale(undefined, "de")).toBe("en");
  });

  it("with no browser language (e.g. robots) opens in EN", () => {
    expect(landingLocale(undefined, null)).toBe("en");
    expect(landingLocale(undefined, "")).toBe("en");
    expect(landingLocale(undefined, "*")).toBe("en");
  });

  it("follows the strongest preference, not the first one written", () => {
    expect(landingLocale(undefined, "en;q=0.5,pt;q=0.9")).toBe("pt");
  });

  it("the language chosen in the switcher beats the browser's", () => {
    expect(landingLocale("en", "pt-PT")).toBe("en");
    expect(landingLocale("pt", "fr")).toBe("pt");
    expect(landingLocale("fr", "pt-PT")).toBe("pt");
  });
});
