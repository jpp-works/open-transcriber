import { describe, expect, it } from "vitest";
import {
  applyDecisionEdits,
  editChanges,
  paragraphsFromText,
  textFromParagraphs,
  type VersionDecision,
} from "./versions";

const ai = (text: string, startMs = 1000): VersionDecision => ({
  text,
  speaker: "Rui Almeida",
  startMs,
  origin: "AI",
  byId: null,
});

describe("summary text", () => {
  it("paragraphs separated by a blank line; single breaks are joined", () => {
    expect(
      paragraphsFromText("Primeiro\ncontinua.\r\n\r\n  Segundo.  \n\n\n\nTerceiro.\n"),
    ).toEqual(["Primeiro continua.", "Segundo.", "Terceiro."]);
    expect(paragraphsFromText("   \n\n ")).toEqual([]);
    expect(paragraphsFromText(textFromParagraphs(["A.", "B."]))).toEqual(["A.", "B."]);
  });
});

describe("edited decisions", () => {
  const current = [
    ai("A formação passa a um orçamento separado."),
    ai("Entrega a 29 de janeiro.", 2000),
  ];

  it("keeps, edits (edited by), removes and adds (added by)", () => {
    const result = applyDecisionEdits(
      current,
      [
        { index: 1, text: "Entrega antecipada para 29 de janeiro." },
        { index: null, text: "  Próxima reunião a 17 de novembro.  " },
        { index: null, text: "   " },
      ],
      "marta",
    );
    expect(result).toMatchObject({ changed: 1, added: 1, removed: 1 });
    expect(result.decisions).toEqual([
      {
        ...current[1],
        text: "Entrega antecipada para 29 de janeiro.",
        origin: "EDITED",
        byId: "marta",
      },
      {
        text: "Próxima reunião a 17 de novembro.",
        speaker: null,
        startMs: null,
        origin: "ADDED",
        byId: "marta",
      },
    ]);
  });

  it("without changes it counts nothing; one added by hand stays added", () => {
    const added: VersionDecision = {
      text: "X",
      speaker: null,
      startMs: null,
      origin: "ADDED",
      byId: "rui",
    };
    const same = applyDecisionEdits([added], [{ index: 0, text: "X" }], "marta");
    expect(same).toMatchObject({ changed: 0, added: 0, removed: 0 });
    expect(editChanges(false, same)).toEqual([]);
    const edited = applyDecisionEdits([added], [{ index: 0, text: "Y" }], "marta");
    expect(edited.decisions[0]).toMatchObject({ origin: "ADDED", byId: "marta", text: "Y" });
  });

  it("what changed, in a fixed order", () => {
    expect(editChanges(true, { changed: 2, added: 1, removed: 1 })).toEqual([
      { code: "text" },
      { code: "decisionsChanged", count: 2 },
      { code: "decisionsAdded", count: 1 },
      { code: "decisionsRemoved", count: 1 },
    ]);
  });
});
