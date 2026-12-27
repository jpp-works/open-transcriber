import { describe, expect, it } from "vitest";
import { firstName, flashCookieValue, parseFlash } from "./flash";

describe("parseFlash", () => {
  it("accepts the known notices", () => {
    expect(parseFlash('{"kind":"signedIn","name":"Ana"}')).toEqual({
      kind: "signedIn",
      name: "Ana",
    });
    expect(parseFlash('{"kind":"signedOut"}')).toEqual({ kind: "signedOut" });
    expect(parseFlash('{"kind":"localeChanged","extra":1}')).toEqual({ kind: "localeChanged" });
  });

  it("ignores broken or unknown values", () => {
    expect(parseFlash(undefined)).toBeNull();
    expect(parseFlash("{")).toBeNull();
    expect(parseFlash('{"kind":"signedIn"}')).toBeNull();
    expect(parseFlash('{"kind":"<script>"}')).toBeNull();
  });
});

describe("calendar notice (return from Microsoft or Google)", () => {
  it("accepts the calendar notice (personal or assistant, connected or not) and rejects corrupted values", () => {
    for (const target of ["personal", "invites"] as const) {
      for (const ok of [true, false]) {
        const flash = { kind: "calendar", target, ok } as const;
        expect(parseFlash(decodeURIComponent(flashCookieValue(flash)))).toEqual(flash);
      }
    }
    expect(parseFlash('{"kind":"calendar","target":"outro","ok":true}')).toBeNull();
    expect(parseFlash('{"kind":"calendar","target":"invites","ok":"sim"}')).toBeNull();
    expect(parseFlash('{"kind":"calendar","target":"invites"}')).toBeNull();
  });
});

describe("firstName", () => {
  it("keeps the first name", () => {
    expect(firstName("Ana Ribeiro")).toBe("Ana");
    expect(firstName("  Joana  Faria ")).toBe("Joana");
  });
});
