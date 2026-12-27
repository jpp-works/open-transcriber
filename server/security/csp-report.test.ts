import { describe, expect, it } from "vitest";
import { blockedOrigin, summarizeCspReport } from "./csp-report";

describe("CSP reports", () => {
  it("from the old format only the directive and the domain are kept, without the page", () => {
    const result = summarizeCspReport({
      "csp-report": {
        "document-uri": "https://transcriber.example.test/pt/reunioes/abc?x=marta@exemplo.test",
        "violated-directive": "script-src-elem",
        "effective-directive": "script-src-elem",
        "blocked-uri": "https://mal.example/x.js?token=1",
        "script-sample": "alert('marta')",
      },
    });
    expect(result).toEqual([{ directive: "script-src-elem", blocked: "mal.example" }]);
    expect(JSON.stringify(result)).not.toMatch(/marta|reunioes|token/);
  });

  it("reads the new format (Reporting API), at most 10 at a time", () => {
    const one = {
      type: "csp-violation",
      body: { effectiveDirective: "img-src", blockedURL: "https://cdn.example/a.png" },
    };
    const result = summarizeCspReport(Array.from({ length: 15 }, () => one));
    expect(result).toHaveLength(10);
    expect(result[0]).toEqual({ directive: "img-src", blocked: "cdn.example" });
  });

  it("browser keywords and junk are kept under control", () => {
    expect(blockedOrigin("inline")).toBe("inline");
    expect(blockedOrigin("eval")).toBe("eval");
    expect(blockedOrigin("data:image/png;base64,AAA")).toBe("data");
    expect(blockedOrigin("<script>alert(1)</script>")).toBe("unknown");
    expect(blockedOrigin(42)).toBe("unknown");
    expect(blockedOrigin(`https://${"a".repeat(200)}.example/`)).toBe("unknown");
    expect(blockedOrigin("x://texto%20livre%20comprido/")).toBe("unknown");
    expect(blockedOrigin("https://Ingest.DE.sentry.io:443/x")).toBe("ingest.de.sentry.io");
    expect(blockedOrigin("about:blank")).toBe("about");
    expect(blockedOrigin(`${"x".repeat(40)}:coisa`)).toBe("unknown");
  });

  it('from a browser extension only "extension" is kept, without its id', () => {
    expect(blockedOrigin("chrome-extension://abcdefghijklmnop/script.js")).toBe("extension");
    expect(blockedOrigin("moz-extension://1234-5678/x.css")).toBe("extension");
    expect(blockedOrigin("safari-web-extension://ABCD/x.js")).toBe("extension");
    expect(summarizeCspReport("x")).toEqual([]);
    expect(summarizeCspReport({ "csp-report": { "violated-directive": "<b>" } })).toEqual([
      { directive: "unknown", blocked: "unknown" },
    ]);
  });
});
