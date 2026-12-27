import { describe, expect, it } from "vitest";
import pt from "@/messages/pt.json";
import { pickMessages } from "./pick-messages";

describe("pickMessages", () => {
  it("picks whole namespaces and paths", () => {
    const messages = { App: { name: "transcriber" }, Auth: { errors: {}, signIn: {}, other: {} } };
    const picked = pickMessages(messages, ["App", "Auth.errors", "Auth.signIn"]);
    expect(Object.keys(picked).sort()).toEqual(["App", "Auth"]);
    expect(Object.keys(picked.Auth as object).sort()).toEqual(["errors", "signIn"]);
    expect(picked.App).toBe(messages.App);
  });

  it("fails early if the path does not exist", () => {
    expect(() => pickMessages(pt, ["App.naoExiste"])).toThrow(/App.naoExiste/);
  });
});
