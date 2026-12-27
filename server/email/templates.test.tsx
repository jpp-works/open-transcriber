import { describe, expect, it } from "vitest";
import { resetPasswordEmail, toLocale, verificationCodeEmail } from "./templates";

const RESET_URL =
  "http://localhost:3001/api/auth/reset-password/abc?callbackURL=%2Fpt%2Frepor-password";

describe("emails", () => {
  it("verification code in PT: subject, HTML and text with the code", async () => {
    const email = await verificationCodeEmail("ana.ribeiro@empresa-exemplo.test", "pt", "105047");
    expect(email.subject).toBe("105047 é o seu código do transcriber");
    expect(email.html).toContain("105047");
    expect(email.html).toContain('lang="pt-PT"');
    expect(email.html).toContain("Código de verificação");
    expect(email.text).toContain("105047");
    expect(email.text).toContain("É válido durante 10 minutos.");
  });

  it("verification code in EN", async () => {
    const email = await verificationCodeEmail("ana@empresa-exemplo.test", "en", "123456");
    expect(email.subject).toBe("123456 is your transcriber code");
    expect(email.html).toContain("Verification code");
    expect(email.html).toContain('lang="en-US"');
  });

  it("password recovery: button and full address with the same link", async () => {
    const email = await resetPasswordEmail("joao@empresa-exemplo.test", "pt", RESET_URL);
    expect(email.subject).toBe("Definir uma password nova no transcriber");
    const escaped = RESET_URL.replace(/&/g, "&amp;");
    expect(email.html).toContain(`href="${escaped}"`);
    expect(email.html).toContain("Definir password nova");
    expect(email.text).toContain(RESET_URL);
    expect(email.text).toContain("só pode ser usado uma vez");
  });
});

describe("toLocale", () => {
  it("accepts pt and en; anything else falls back to pt", () => {
    expect(toLocale("en")).toBe("en");
    expect(toLocale("pt")).toBe("pt");
    expect(toLocale("fr")).toBe("pt");
    expect(toLocale(null)).toBe("pt");
  });
});
