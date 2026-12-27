import { describe, expect, it } from "vitest";
import { mergeCookies } from "./cookies";

const TWO_FACTOR = "better-auth.two_factor";

describe("mergeCookies", () => {
  it("the new 2FA cookie replaces another person's old one (the code went to the wrong person)", () => {
    const browser = `theme=light; ${TWO_FACTOR}=marta-antigo; NEXT_LOCALE=pt`;
    const merged = mergeCookies(browser, [
      `${TWO_FACTOR}=ines-novo; Path=/; HttpOnly; Max-Age=600`,
    ]);
    expect(merged).toContain(`${TWO_FACTOR}=ines-novo`);
    expect(merged).not.toContain("marta-antigo");
    expect(merged.match(new RegExp(TWO_FACTOR, "g"))).toHaveLength(1);
    expect(merged).toContain("theme=light");
    expect(merged).toContain("NEXT_LOCALE=pt");
  });

  it("adds new cookies when the browser does not have them", () => {
    expect(mergeCookies(null, [`${TWO_FACTOR}=abc; Path=/`])).toBe(`${TWO_FACTOR}=abc`);
    expect(mergeCookies("", [`a=1; Path=/`, `b=2`])).toBe("a=1; b=2");
  });

  it("cookies deleted by the response go away", () => {
    const browser = "better-auth.session_token=antigo; theme=dark";
    expect(mergeCookies(browser, ["better-auth.session_token=; Max-Age=0; Path=/"])).toBe(
      "theme=dark",
    );
    expect(
      mergeCookies(browser, ["better-auth.session_token=x; Expires=Thu, 01 Jan 1970 00:00:00 GMT"]),
    ).toBe("theme=dark");
  });

  it("keeps values with '=' (signed cookies)", () => {
    expect(mergeCookies("a=b=c", [])).toBe("a=b=c");
    expect(mergeCookies(null, ["sig=abc.def==; Path=/"])).toBe("sig=abc.def==");
  });
});
