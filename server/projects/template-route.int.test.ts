import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { EMAIL_DOMAIN } from "@/prisma/seed/example-company";
import { writeSeed } from "@/prisma/seed/write";
import { loadCtxForUser, type MemberCtx } from "@/server/auth/context";
import { templateDocx } from "@/tests/fixtures/templates";
import { resetTestDb, testDb } from "@/tests/integration/db";

// The minutes template route: without a company session (developer included) 401; those who may
// not, 404; demo and large file rejected.

const mocks = vi.hoisted(() => ({ ctx: null as unknown }));
vi.mock("@/server/auth/session", () => ({ getAppCtx: async () => mocks.ctx }));
vi.mock("@/server/data/db", async () => {
  const { testDb } = await import("@/tests/integration/db");
  const { scopeToCompany } = await import("@/server/data/scoped");
  return { prisma: testDb, forCompany: (id: string) => scopeToCompany(testDb, id) };
});

const { GET, POST } = await import("@/app/api/projects/[id]/template/route");

let aurora: string;
const ctx: Record<"admin" | "joana", MemberCtx> = {} as never;

async function ctxOf(email: string) {
  const user = await testDb.user.findUniqueOrThrow({ where: { email } });
  const loaded = await loadCtxForUser(testDb, user.id);
  if (loaded?.kind !== "member") throw new Error(`no context: ${email}`);
  return loaded;
}

async function post(who: unknown, body: Uint8Array, headers: Record<string, string> = {}) {
  mocks.ctx = who;
  const form = new FormData();
  form.set("file", new File([Buffer.from(body)], "Ata.docx"));
  const request = new Request(`http://app.test/api/projects/${aurora}/template`, {
    method: "POST",
    body: form,
    headers: { origin: "http://app.test", host: "app.test" },
  });
  // The declared size, as in a browser.
  const bytes = new Uint8Array(await request.arrayBuffer());
  return POST(
    new Request(request.url, {
      method: "POST",
      body: bytes,
      headers: {
        origin: "http://app.test",
        host: "app.test",
        "content-type": request.headers.get("content-type")!,
        "content-length": String(bytes.byteLength),
        ...headers,
      },
    }),
    { params: Promise.resolve({ id: aurora }) },
  );
}

beforeAll(async () => {
  await resetTestDb();
  const { exampleId } = await writeSeed(testDb, { regular: "x", temporary: "y" }, "d@x.test");
  ctx.admin = await ctxOf(`rui.almeida@${EMAIL_DOMAIN}`);
  ctx.joana = await ctxOf(`joana.faria@${EMAIL_DOMAIN}`);
  aurora = (
    await testDb.project.findFirstOrThrow({ where: { code: "2026-014", companyId: exampleId } })
  ).id;
}, 120_000);

afterAll(async () => {
  await testDb.$disconnect();
});

describe("minutes template route", () => {
  it("the admin uploads and downloads", async () => {
    const response = await post(ctx.admin, await templateDocx());
    expect(response.status).toBe(200);
    mocks.ctx = ctx.admin;
    const download = await GET(new Request(`http://app.test/api/projects/${aurora}/template`), {
      params: Promise.resolve({ id: aurora }),
    });
    expect(download.status).toBe(200);
    expect(download.headers.get("Content-Security-Policy")).toContain("sandbox");
  });

  it("the developer and anyone without a session get 401; the user, 404", async () => {
    const bytes = await templateDocx();
    expect((await post({ kind: "developer", userId: "d" }, bytes)).status).toBe(401);
    expect((await post(null, bytes)).status).toBe(401);
    expect((await post(ctx.joana, bytes)).status).toBe(404);
  });

  it("in the demo, rejected before reading the file", async () => {
    const response = await post({ ...ctx.admin, isDemo: true }, await templateDocx());
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ ok: false, error: "demoDisabled" });
  });

  it("a file above 10 MB is rejected", async () => {
    const response = await post(ctx.admin, new Uint8Array(11 * 1024 * 1024));
    expect(response.status).toBe(413);
  });

  it("a request from another site is rejected", async () => {
    const response = await post(ctx.admin, await templateDocx(), {
      origin: "https://outro-site.example",
    });
    expect(response.status).toBe(403);
  });
});
