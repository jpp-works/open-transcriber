import { afterEach, describe, expect, it, vi } from "vitest";
import { FLASH_COOKIE, parseFlash } from "@/lib/flash";
import { oauthReturn } from "./oauth-return";

// Return from Microsoft or Google: where it goes and which notice it carries.

const BASE = "https://exemplo.test";

/** The notice cookie, read the way the browser reads it. */
function flashOf(response: Response) {
  const cookie = response.headers.get("Set-Cookie") ?? "";
  const value = cookie.split(";")[0]!.slice(FLASH_COOKIE.length + 1);
  return parseFlash(decodeURIComponent(value));
}

afterEach(() => vi.unstubAllEnvs());

describe("return from Microsoft or Google", () => {
  it("the assistant account goes back to Admin, on the assistant tab, with the connected notice", () => {
    const response = oauthReturn(BASE, "pt", "invites", true);
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe(`${BASE}/pt/gestao?separador=assistente`);
    expect(flashOf(response)).toEqual({ kind: "calendar", target: "invites", ok: true });
  });

  it("the personal calendar goes back to the Calendar with the connected notice", () => {
    const response = oauthReturn(BASE, "pt", "personal", true);
    expect(response.headers.get("Location")).toBe(`${BASE}/pt/agenda`);
    expect(flashOf(response)).toEqual({ kind: "calendar", target: "personal", ok: true });
  });

  it("in English goes back to the English URLs", () => {
    expect(oauthReturn(BASE, "en", "invites", true).headers.get("Location")).toBe(
      `${BASE}/en/management?separador=assistente`,
    );
    expect(oauthReturn(BASE, "en", "personal", true).headers.get("Location")).toBe(
      `${BASE}/en/calendar`,
    );
  });

  it("on failure goes back to the same place with the failure notice", () => {
    const invites = oauthReturn(BASE, "pt", "invites", false);
    expect(invites.headers.get("Location")).toBe(`${BASE}/pt/gestao?separador=assistente`);
    expect(flashOf(invites)).toEqual({ kind: "calendar", target: "invites", ok: false });
    const personal = oauthReturn(BASE, "en", "personal", false);
    expect(personal.headers.get("Location")).toBe(`${BASE}/en/calendar`);
    expect(flashOf(personal)).toEqual({ kind: "calendar", target: "personal", ok: false });
  });

  it("the notice lasts 60 s, applies to the whole site and the browser can read it", () => {
    const cookie = oauthReturn(BASE, "pt", "invites", true).headers.get("Set-Cookie") ?? "";
    expect(cookie.startsWith(`${FLASH_COOKIE}=`)).toBe(true);
    expect(cookie).toContain("Path=/");
    expect(cookie).toContain("Max-Age=60");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).not.toMatch(/HttpOnly/i);
    expect(cookie).not.toContain("Secure");
    vi.stubEnv("NODE_ENV", "production");
    expect(oauthReturn(BASE, "pt", "invites", true).headers.get("Set-Cookie")).toContain("Secure");
  });
});
