import { describe, expect, it } from "vitest";
import robots from "./robots";

describe("robots.txt", () => {
  it("allows indexing of the landing page only and closes the rest, including the demo", () => {
    const rules = robots().rules;
    const rule = Array.isArray(rules) ? rules[0]! : rules;
    expect(rule.allow).toEqual(expect.arrayContaining(["/$", "/pt$", "/en$"]));
    expect(rule.disallow).toBe("/");
    expect(JSON.stringify(rule.allow)).not.toContain("demo");
  });
});
