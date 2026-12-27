import { readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

// Without RESEND_API_KEY nothing goes out: the email stays in the local outbox. With a key it goes
// through Resend.

const OUTBOX = path.join(tmpdir(), `transcriber-send-${process.pid}.jsonl`);
vi.stubEnv("EMAIL_OUTBOX_FILE", OUTBOX);
// No database: nobody belongs to a demo copy (that part is tested in server/demo/demo.int.test.ts).
vi.mock("@/server/data/db", () => ({ prisma: { user: { findUnique: async () => null } } }));
const { sendEmail } = await import("./send");

const email = {
  to: "joana.faria@empresa-exemplo.test",
  subject: "Teste",
  text: "Olá",
  kind: "test",
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.stubEnv("RESEND_API_KEY", "");
});

afterAll(async () => {
  await rm(OUTBOX, { force: true });
});

describe("sending emails", () => {
  it("without a Resend key: stays in the local outbox and nothing goes out", async () => {
    vi.stubEnv("RESEND_API_KEY", "");
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    await sendEmail(email);
    expect(fetchSpy).not.toHaveBeenCalled();
    const lines = (await readFile(OUTBOX, "utf8")).trim().split("\n");
    expect(JSON.parse(lines.at(-1)!)).toMatchObject({ to: email.to, kind: "test" });
  });

  it("with a key: sends through Resend with the configured sender", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_teste");
    vi.stubEnv("EMAIL_FROM", "transcriber <nao-responder@exemplo.test>");
    const fetchSpy = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchSpy);
    await sendEmail(email);
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.headers.Authorization).toBe("Bearer re_teste");
    expect(JSON.parse(init.body)).toMatchObject({
      from: "transcriber <nao-responder@exemplo.test>",
      to: email.to,
    });
  });

  it("if Resend rejects it, the error is not hidden", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_teste");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("nope", { status: 422 })));
    await expect(sendEmail(email)).rejects.toThrow(/Resend rejected the email \(422\)/);
  });
});
