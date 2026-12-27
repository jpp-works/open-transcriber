import { afterEach, describe, expect, it, vi } from "vitest";
import { createRateLimiter } from "@/server/demo/rate-limit";
import type { OutgoingEmail } from "@/server/email/send";
import { submitDemoRequest, type DemoRequestDeps } from "./request";

// Demo request from the landing page.

const VALID = { name: "Marta Fictícia", email: "marta@exemplo.test", company: "Obras Norte, Lda." };
const AT = new Date("2026-07-01T13:05:00Z"); // 14:05 in Lisbon (summer time)

function setup(overrides: Partial<DemoRequestDeps> = {}) {
  const sent: OutgoingEmail[] = [];
  const deps: DemoRequestDeps = {
    to: "pedidos@exemplo.test",
    send: async (email) => void sent.push(email),
    perIp: createRateLimiter({ limit: 5, windowMs: 3_600_000 }),
    overall: createRateLimiter({ limit: 30, windowMs: 3_600_000 }),
    now: AT,
    ...overrides,
  };
  return { sent, deps };
}

const where = { locale: "en" as const, ip: "203.0.113.7" };

afterEach(() => vi.restoreAllMocks());

describe("request a demo", () => {
  it("sends to the address in the variable, with replies to the requester, the fields, Lisbon time and the language", async () => {
    const { sent, deps } = setup();
    expect(await submitDemoRequest(VALID, where, deps)).toEqual({ ok: true });
    expect(sent).toHaveLength(1);
    const email = sent[0]!;
    expect(email.to).toBe("pedidos@exemplo.test");
    expect(email.replyTo).toBe("marta@exemplo.test");
    expect(email.kind).toBe("demoRequest");
    for (const text of [email.text, email.html ?? ""]) {
      expect(text).toContain("Marta Fictícia");
      expect(text).toContain("marta@exemplo.test");
      expect(text).toContain("Obras Norte, Lda.");
      expect(text).toContain("14:05");
      expect(text).toContain("Inglês");
    }
    // The subject carries no data about the requester (it appears in the logs without Resend).
    expect(email.subject).not.toContain("Marta");
  });

  it("the three fields are required and the email must be valid", async () => {
    const { sent, deps } = setup();
    for (const input of [
      { ...VALID, name: "  " },
      { ...VALID, company: "" },
      { ...VALID, email: "" },
      { ...VALID, email: "marta@" },
      { ...VALID, name: "x".repeat(101) },
      {},
    ]) {
      expect(await submitDemoRequest(input, where, deps)).toEqual({ ok: false, error: "invalid" });
    }
    expect(sent).toHaveLength(0);
  });

  it("strips line breaks and invisible characters from the name and company", async () => {
    const { sent, deps } = setup();
    await submitDemoRequest(
      { ...VALID, name: "Marta\r\nBcc: x@y​", company: "Obras\u0000 Norte" },
      where,
      deps,
    );
    expect(sent[0]!.text).toContain("Marta Bcc : x@y");
    expect(sent[0]!.text).toContain("Obras Norte");
    expect(sent[0]!.text).not.toMatch(/Marta\r?\n/);
  });

  it("a URL typed in the name or company does not arrive as a clickable link", async () => {
    const { sent, deps } = setup();
    await submitDemoRequest(
      { ...VALID, name: "Veja https://mal.example/x", company: "http://outro.example" },
      where,
      deps,
    );
    for (const text of [sent[0]!.text, sent[0]!.html ?? ""]) {
      expect(text).not.toContain("https://mal");
      expect(text).not.toContain("http://outro");
      expect(text).toContain("https : / / mal.example / x");
    }
    // The requester's email stays the same (it is for replying).
    expect(sent[0]!.text).toContain("marta@exemplo.test");
  });

  it("without the Resend key outside the tests, fails and sends nothing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { sent, deps } = setup({ canSend: false });
    expect(await submitDemoRequest(VALID, where, deps)).toEqual({ ok: false, error: "generic" });
    expect(sent).toHaveLength(0);
  });

  it("the hidden field filled in looks successful, but sends nothing", async () => {
    const { sent, deps } = setup();
    expect(await submitDemoRequest({ ...VALID, extra: "spam" }, where, deps)).toEqual({ ok: true });
    expect(sent).toHaveLength(0);
  });

  it("the 6th valid request in the same hour from the same address is rejected; invalid ones do not count", async () => {
    const { sent, deps } = setup();
    for (let i = 0; i < 3; i++) await submitDemoRequest({ ...VALID, email: "x" }, where, deps);
    for (let i = 0; i < 5; i++) {
      expect(await submitDemoRequest(VALID, where, deps)).toEqual({ ok: true });
    }
    expect(await submitDemoRequest(VALID, where, deps)).toEqual({ ok: false, error: "tooMany" });
    // Another address can still ask.
    expect(await submitDemoRequest(VALID, { ...where, ip: "198.51.100.1" }, deps)).toEqual({
      ok: true,
    });
    expect(sent).toHaveLength(6);
  });

  it("a failed send does not spend the limit", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let fail = true;
    const { sent, deps } = setup();
    const send = deps.send;
    deps.send = async (email) => {
      if (fail) throw new Error("falhou");
      await send(email);
    };
    for (let i = 0; i < 5; i++) {
      expect(await submitDemoRequest(VALID, where, deps)).toEqual({ ok: false, error: "generic" });
    }
    fail = false;
    for (let i = 0; i < 5; i++) {
      expect(await submitDemoRequest(VALID, where, deps)).toEqual({ ok: true });
    }
    expect(sent).toHaveLength(5);
  });

  it("more than 30 requests per hour in total are rejected, wherever they come from", async () => {
    const { sent, deps } = setup();
    for (let i = 0; i < 30; i++) {
      await submitDemoRequest(VALID, { ...where, ip: `198.51.100.${i}` }, deps);
    }
    expect(await submitDemoRequest(VALID, { ...where, ip: "192.0.2.1" }, deps)).toEqual({
      ok: false,
      error: "tooMany",
    });
    expect(sent).toHaveLength(30);
  });

  it("without a configured address (or with an invalid one) fails and sends nothing", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const to of [undefined, "", "não-é-email"]) {
      const { sent, deps } = setup({ to });
      expect(await submitDemoRequest(VALID, where, deps)).toEqual({ ok: false, error: "generic" });
      expect(sent).toHaveLength(0);
    }
    expect(error).toHaveBeenCalled();
  });

  it("if sending fails, it returns an error and nothing about the requester goes to the logs", async () => {
    const logs: unknown[] = [];
    for (const level of ["error", "warn", "info", "log"] as const) {
      vi.spyOn(console, level).mockImplementation((...args) => void logs.push(...args));
    }
    const { deps } = setup({
      send: async () => {
        throw new Error("Resend recusou o email (422): marta@exemplo.test Marta Fictícia");
      },
    });
    expect(await submitDemoRequest(VALID, where, deps)).toEqual({ ok: false, error: "generic" });
    const written = JSON.stringify(logs, (_k, v) => (v instanceof Error ? v.message : v));
    expect(written).not.toContain("marta@exemplo.test");
    expect(written).not.toContain("Marta");
    expect(written).not.toContain("Obras");
  });
});
