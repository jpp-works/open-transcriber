import { afterAll, describe, expect, it } from "vitest";

// Runs against the test database (TEST_DATABASE_URL), prepared in global-setup.
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
const { GET } = await import("./route");
const { prisma } = await import("@/server/data/db");

afterAll(() => prisma.$disconnect());

describe("GET /api/health", () => {
  it("answers ok with the database connected, without cache", async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ ok: true });
  });
});
