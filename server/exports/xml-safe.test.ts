import { describe, expect, it } from "vitest";
import { xmlSafe } from "./template-data";

describe("text safe for Word", () => {
  it("strips control characters, non-characters and loose emoji halves", () => {
    expect(xmlSafe("a\u0001b\u000Bc\uFFFEd\uFFFFe")).toBe("abcde");
    expect(xmlSafe("x\uD83Dy\uDE00z")).toBe("xyz");
  });

  it("keeps line breaks, tabs, accents and whole emojis", () => {
    expect(xmlSafe("Olá\tmundo\nnova linha 😀 — ação")).toBe("Olá\tmundo\nnova linha 😀 — ação");
  });
});
