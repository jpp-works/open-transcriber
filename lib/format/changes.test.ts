import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import pt from "@/messages/pt.json";
import { describeChanges } from "./changes";

const t = createTranslator({ locale: "pt", messages: pt, namespace: "SummaryChanges" });

describe("what changed in a version", () => {
  it("joins the changes, with a capital first letter", () => {
    const say = (key: string, values?: Record<string, number>) => t(key as "text", values);
    expect(describeChanges([{ code: "decisionsChanged", count: 1 }, { code: "note" }], say)).toBe(
      "Alterou 1 decisão, adicionou uma nota",
    );
    expect(describeChanges([{ code: "text" }, { code: "decisionsRemoved", count: 2 }], say)).toBe(
      "Alterou o texto, removeu 2 decisões",
    );
    expect(describeChanges([{ code: "restored", number: 1 }], say)).toBe("Restaurou a versão 1");
    expect(describeChanges([{ code: "aiGenerated" }], say)).toBe("Resumo gerado");
  });
});
