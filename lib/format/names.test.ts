import { describe, expect, it } from "vitest";
import { displayName, nameKey } from "./names";

describe("displayName", () => {
  it('"Surname, Name" from Teams is shown as "Name Surname"', () => {
    expect(displayName("Barros, Alda Isabel")).toBe("Alda Isabel Barros");
    expect(displayName("Silva,Marta")).toBe("Marta Silva");
    expect(displayName("  Matos ,  Luís Miguel ")).toBe("Luís Miguel Matos");
  });

  it("names without a comma stay as they came", () => {
    expect(displayName("Marta Silva")).toBe("Marta Silva");
    expect(displayName("#4815")).toBe("#4815");
  });

  it("with two commas, or with no text on one side, stays as it came", () => {
    expect(displayName("Silva, Marta, PM")).toBe("Silva, Marta, PM");
    expect(displayName("Silva,")).toBe("Silva,");
    expect(displayName(", Marta")).toBe(", Marta");
    expect(displayName(",")).toBe(",");
  });
});

describe("nameKey: recognising colleagues by name", () => {
  it("ignores accents, case and extra spaces", () => {
    expect(nameKey("  Inês   Carvalho ")).toBe("ines carvalho");
    expect(nameKey("INÊS CARVALHO")).toBe(nameKey("Ines Carvalho"));
  });

  it('the Teams format "Surname, Name" counts as "Name Surname"', () => {
    expect(nameKey("Silva, Marta")).toBe(nameKey("Marta Silva"));
  });

  it("what comes in brackets at the end does not count", () => {
    expect(nameKey("Marta Silva (Externo)")).toBe(nameKey("Marta Silva"));
    expect(nameKey("Silva, Marta (Empresa Exemplo)")).toBe(nameKey("Marta Silva"));
  });

  it("only the full name: a middle name makes a difference", () => {
    expect(nameKey("Marta Silva")).not.toBe(nameKey("Marta Sofia Silva"));
  });
});
