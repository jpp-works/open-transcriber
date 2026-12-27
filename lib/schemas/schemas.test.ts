import { describe, expect, it } from "vitest";
import { memberSchema } from "./members";
import { nextProjectCode, projectSchema, projectTeamSchema } from "./projects";

const member = {
  name: " Joana Faria ",
  email: " Joana.Faria@Empresa-Exemplo.test ",
  jobTitle: "",
  access: "USER" as const,
  projectIds: [],
  active: true,
};

describe("user", () => {
  it("trims spaces, lower-cases the email and accepts an empty job title", () => {
    expect(memberSchema.parse(member)).toMatchObject({
      name: "Joana Faria",
      email: "joana.faria@empresa-exemplo.test",
      jobTitle: "",
    });
  });

  it("name and email are required, with the error keys", () => {
    const result = memberSchema.safeParse({ ...member, name: " ", email: "joana" });
    expect(result.success).toBe(false);
    expect(result.error!.issues.map((i) => i.message).sort()).toEqual([
      "emailInvalid",
      "nameRequired",
    ]);
  });
});

describe("project", () => {
  it("code and name are required; client is optional", () => {
    expect(projectSchema.parse({ code: " 2026-030 ", name: "Novo", client: "" })).toEqual({
      code: "2026-030",
      name: "Novo",
      client: "",
    });
    expect(projectSchema.safeParse({ code: "", name: "", client: "" }).success).toBe(false);
  });

  it("the same person cannot be PM and on the team", () => {
    const base = { projectId: "p1", pmIds: ["a"], memberIds: ["b"] };
    expect(projectTeamSchema.safeParse(base).success).toBe(true);
    const both = projectTeamSchema.safeParse({ ...base, memberIds: ["a", "b"] });
    expect(both.success).toBe(false);
    expect(both.error!.issues[0]!.message).toBe("pmAndMember");
  });

  it("suggested code: the next number of the year", () => {
    expect(nextProjectCode(["2026-014", "2026-021", "2026-009", "OE-001"], 2026)).toBe("2026-022");
    expect(nextProjectCode(["2025-040"], 2026)).toBe("2026-001");
  });
});
