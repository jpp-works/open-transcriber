import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EMAIL_DOMAIN, OTHER_COMPANY } from "@/prisma/seed/example-company";
import { writeSeed } from "@/prisma/seed/write";
import { resetTestDb, testDb } from "@/tests/integration/db";
import { ctxCan, loadCtxForUser } from "./context";

const HASHES = { regular: "x", temporary: "y" };
const userId = async (email: string) =>
  (await testDb.user.findUniqueOrThrow({ where: { email } })).id;
const ctxOf = async (email: string) => loadCtxForUser(testDb, await userId(email));
const at = (name: string) => `${name}@${EMAIL_DOMAIN}`;

let otherCompanyId: string;

beforeAll(async () => {
  await resetTestDb();
  ({ otherId: otherCompanyId } = await writeSeed(testDb, HASHES, "developer@transcriber.test"));
}, 120_000);

afterAll(async () => {
  await testDb.$disconnect();
});

describe("session context", () => {
  it("PM: role, company and the projects they manage", async () => {
    const marta = await ctxOf(at("marta.silva"));
    expect(marta?.kind).toBe("member");
    if (marta?.kind !== "member") return;
    expect(marta.role).toBe("PM");
    expect(marta.companyName).toBe("Empresa Exemplo, Lda.");
    expect(marta.companyShowLogo).toBe(false);
    expect(marta.companyTimeZone).toBe("Europe/Lisbon");

    const projects = await testDb.project.findMany({
      where: { id: { in: [...marta.managedProjectIds] } },
    });
    expect(projects.map((p) => p.code)).toEqual(["2026-014"]);

    const portal = await testDb.project.findFirstOrThrow({ where: { code: "2026-021" } });
    expect(ctxCan(marta, "meeting.view", { projectId: projects[0]!.id, meeting: "none" })).toBe(
      true,
    );
    expect(ctxCan(marta, "meeting.view", { projectId: portal.id, meeting: "none" })).toBe(false);
  });

  it("user and admin", async () => {
    expect((await ctxOf(at("joana.faria")))?.role).toBe("USER");
    expect((await ctxOf(at("rui.almeida")))?.role).toBe("ADMIN");
  });

  it("invited: gets in, but must set the password", async () => {
    expect((await ctxOf(at("ines.carvalho")))?.mustChangePassword).toBe(true);
  });

  it("inactive: no context", async () => {
    expect(await ctxOf(at("luis.pires"))).toBeNull();
  });

  it("company suspended or closing: no context", async () => {
    const paulo = `${OTHER_COMPANY.admin.email}@${OTHER_COMPANY.domain}`;
    expect(await ctxOf(paulo)).not.toBeNull();
    for (const status of ["SUSPENDED", "CLOSING"] as const) {
      await testDb.company.update({ where: { id: otherCompanyId }, data: { status } });
      expect(await ctxOf(paulo)).toBeNull();
    }
    await testDb.company.update({ where: { id: otherCompanyId }, data: { status: "ACTIVE" } });
  });

  it("developer: no company and only the platform panel", async () => {
    const dev = await ctxOf("developer@transcriber.test");
    expect(dev?.kind).toBe("developer");
    expect(dev?.memberId).toBeNull();
    expect(dev && ctxCan(dev, "platform.companies")).toBe(true);
    expect(dev && ctxCan(dev, "bot.send")).toBe(false);
  });

  it("a user that does not exist: no context", async () => {
    expect(await loadCtxForUser(testDb, "nao-existe")).toBeNull();
  });
});
