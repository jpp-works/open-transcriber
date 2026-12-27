import { describe, expect, it } from "vitest";
import { changePasswordSchema, newPasswordSchema, PASSWORD_MIN_LENGTH } from "./auth";

// Passwords of at least 12 characters.

describe("new password", () => {
  it("the minimum is 12 characters", () => {
    expect(PASSWORD_MIN_LENGTH).toBe(12);
  });

  it("11 characters are rejected, when setting and when changing", () => {
    const password = "Abcdefgh123";
    expect(newPasswordSchema.safeParse({ password, confirm: password }).success).toBe(false);
    expect(
      changePasswordSchema.safeParse({ current: "atual", password, confirm: password }).success,
    ).toBe(false);
  });

  it("12 characters are accepted, when setting and when changing", () => {
    const password = "Abcdefgh1234";
    expect(newPasswordSchema.safeParse({ password, confirm: password }).success).toBe(true);
    expect(
      changePasswordSchema.safeParse({ current: "atual", password, confirm: password }).success,
    ).toBe(true);
  });
});
