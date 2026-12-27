import { describe, expect, it } from "vitest";
import { maskEmail } from "./email";

describe("maskEmail", () => {
  it("shows only the first letter and the domain", () => {
    expect(maskEmail("ana.ribeiro@empresa.example")).toBe("a•••@empresa.example");
    expect(maskEmail("rui@estruturas.example")).toBe("r•••@estruturas.example");
  });

  it("does not fail with odd values", () => {
    expect(maskEmail("sem-arroba")).toBe("•••");
    expect(maskEmail("@empresa.example")).toBe("•••");
  });
});
