import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EMAIL_DOMAIN, OTHER_COMPANY } from "@/prisma/seed/example-company";
import { writeSeed } from "@/prisma/seed/write";
import { loadCtxForUser, type MemberCtx } from "@/server/auth/context";
import { scopeToCompany } from "@/server/data/scoped";
import type { Storage, StoredFile } from "@/server/storage";
import { companyPrefix } from "@/server/storage/keys";
import { asDocm, templateDocx } from "@/tests/fixtures/templates";
import { resetTestDb, testDb } from "@/tests/integration/db";
import { loadProjectContext } from "./documents";
import {
  activeTemplate,
  recordTemplateDownload,
  removeTemplate,
  templateOriginal,
  uploadTemplate,
} from "./templates";

// Minutes template per project: who can, a single active one, nothing is deleted, activity log,
// demo and isolation between companies.

const NOW = new Date("2026-12-15T15:00:00Z");

class MemoryStorage implements Storage {
  files = new Map<string, StoredFile>();
  async put(key: string, file: StoredFile) {
    this.files.set(key, file);
  }
  async get(key: string) {
    return this.files.get(key) ?? null;
  }
  async remove(key: string) {
    this.files.delete(key);
  }
  async removePrefix(prefix: string) {
    for (const key of [...this.files.keys()]) if (key.startsWith(prefix)) this.files.delete(key);
  }
}

let companyId: string;
let otherId: string;
let aurora: string; // PM: Marta
let portal: string; // PM: Sofia
let otherProject: string;
const ctx: Record<"admin" | "marta" | "sofia" | "joana" | "paulo", MemberCtx> = {} as never;
const dbOf = (c: MemberCtx) => scopeToCompany(testDb, c.companyId);
const auditOf = (action: string) =>
  testDb.auditLog.findMany({ where: { action }, orderBy: { at: "asc" } });

async function ctxOf(email: string) {
  const user = await testDb.user.findUniqueOrThrow({ where: { email } });
  const loaded = await loadCtxForUser(testDb, user.id);
  if (loaded?.kind !== "member") throw new Error(`no context: ${email}`);
  return loaded;
}

const upload = async (who: MemberCtx, projectId: string, storage = new MemoryStorage()) =>
  uploadTemplate(
    dbOf(who),
    storage,
    who,
    projectId,
    { name: "Ata Aurora.docx", bytes: await templateDocx(["{{titulo}}", "{{resumo}}"]) },
    NOW,
  );

beforeAll(async () => {
  await resetTestDb();
  ({ exampleId: companyId, otherId } = await writeSeed(
    testDb,
    { regular: "x", temporary: "y" },
    "d@x.test",
  ));
  ctx.admin = await ctxOf(`rui.almeida@${EMAIL_DOMAIN}`);
  ctx.marta = await ctxOf(`marta.silva@${EMAIL_DOMAIN}`);
  ctx.sofia = await ctxOf(`sofia.rocha@${EMAIL_DOMAIN}`);
  ctx.joana = await ctxOf(`joana.faria@${EMAIL_DOMAIN}`);
  ctx.paulo = await ctxOf(`${OTHER_COMPANY.admin.email}@${OTHER_COMPANY.domain}`);
  const code = (c: string, id: string) =>
    testDb.project.findFirstOrThrow({ where: { code: c, companyId: id } }).then((p) => p.id);
  aurora = await code("2026-014", companyId);
  portal = await code("2026-021", companyId);
  otherProject = await code(OTHER_COMPANY.project.code, otherId);
}, 120_000);

afterAll(async () => {
  await testDb.$disconnect();
});

describe("project minutes template", () => {
  it("the admin and the project's PM upload; the file is in the company's folder", async () => {
    const storage = new MemoryStorage();
    expect(await upload(ctx.marta, aurora, storage)).toMatchObject({
      ok: true,
      fields: ["titulo", "resumo"],
    });
    const [key] = [...storage.files.keys()];
    expect(key!.startsWith(`${companyPrefix(companyId)}projects/${aurora}/templates/`)).toBe(true);
    expect((await upload(ctx.admin, portal)).ok).toBe(true);
    const context = await loadProjectContext(dbOf(ctx.marta), ctx.marta, aurora);
    expect(context?.template).toMatchObject({ name: "Ata Aurora.docx", createdBy: "Marta Silva" });
    expect(context?.template?.missing).toContain("tarefas");
  });

  it("the user, another project's PM and the developer cannot", async () => {
    expect(await upload(ctx.joana, aurora)).toEqual({ ok: false, error: "forbidden" });
    expect(await upload(ctx.sofia, aurora)).toEqual({ ok: false, error: "forbidden" });
    const developer = { ...ctx.admin, role: "DEVELOPER" } as unknown as MemberCtx;
    expect(await upload(developer, aurora)).toEqual({ ok: false, error: "forbidden" });
    expect(await removeTemplate(dbOf(ctx.sofia), ctx.sofia, aurora, NOW)).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(await templateOriginal(dbOf(ctx.joana), ctx.joana, aurora)).toBeNull();
  });

  it("a rejected template stores nothing", async () => {
    const storage = new MemoryStorage();
    const before = await testDb.projectTemplate.count();
    const result = await uploadTemplate(
      dbOf(ctx.admin),
      storage,
      ctx.admin,
      aurora,
      { name: "Macros.docm", bytes: asDocm(await templateDocx()) },
      NOW,
    );
    expect(result).toMatchObject({ ok: false, error: "macros" });
    expect(storage.files.size).toBe(0);
    expect(await testDb.projectTemplate.count()).toBe(before);
  });

  it("replacing archives the previous one; removing archives; nothing is deleted", async () => {
    const first = await activeTemplate(dbOf(ctx.admin), aurora);
    const second = await upload(ctx.admin, aurora);
    if (!second.ok) throw new Error("devia carregar");
    expect((await activeTemplate(dbOf(ctx.admin), aurora))?.id).toBe(second.templateId);
    expect(
      await testDb.projectTemplate.findUniqueOrThrow({ where: { id: first!.id } }),
    ).toMatchObject({ archivedById: ctx.admin.memberId });
    expect(await removeTemplate(dbOf(ctx.marta), ctx.marta, aurora, NOW)).toEqual({ ok: true });
    expect(await activeTemplate(dbOf(ctx.admin), aurora)).toBeNull();
    expect(await testDb.projectTemplate.count({ where: { projectId: aurora } })).toBe(2);
  });

  it("two uploads at the same time leave a single active template", async () => {
    const results = await Promise.all([upload(ctx.admin, aurora), upload(ctx.marta, aurora)]);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(
      await testDb.projectTemplate.count({ where: { projectId: aurora, archivedAt: null } }),
    ).toBe(1);
  });

  it("the database rejects two active templates in the same project", async () => {
    const active = await testDb.projectTemplate.findFirstOrThrow({
      where: { projectId: aurora, archivedAt: null },
    });
    await expect(
      testDb.projectTemplate.create({
        data: { ...active, id: undefined, storageKey: "outra" },
      }),
    ).rejects.toThrow();
  });

  it("uploading, replacing, removing and downloading are logged", async () => {
    const template = await templateOriginal(dbOf(ctx.marta), ctx.marta, aurora);
    await recordTemplateDownload(dbOf(ctx.marta), ctx.marta, template!, aurora);
    for (const action of ["uploaded", "replaced", "removed", "downloaded"]) {
      expect(await auditOf(`projectTemplate.${action}`)).not.toHaveLength(0);
    }
  });

  it("the demo cannot upload or remove", async () => {
    const demo = { ...ctx.admin, isDemo: true };
    expect(await upload(demo, portal)).toEqual({ ok: false, error: "demoDisabled" });
    expect(await removeTemplate(dbOf(demo), demo, portal, NOW)).toEqual({
      ok: false,
      error: "demoDisabled",
    });
  });

  it("one company neither sees nor uses another's template", async () => {
    expect(await activeTemplate(dbOf(ctx.paulo), aurora)).toBeNull();
    expect(await templateOriginal(dbOf(ctx.paulo), ctx.paulo, aurora)).toBeNull();
    expect(await upload(ctx.paulo, aurora)).toEqual({ ok: false, error: "forbidden" });
    expect(await activeTemplate(dbOf(ctx.paulo), otherProject)).toBeNull();
  });
});
