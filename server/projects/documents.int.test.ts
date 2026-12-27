import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EMAIL_DOMAIN, OTHER_COMPANY } from "@/prisma/seed/example-company";
import { writeSeed } from "@/prisma/seed/write";
import { loadCtxForUser, type MemberCtx } from "@/server/auth/context";
import { scopeToCompany } from "@/server/data/scoped";
import type { Storage, StoredFile } from "@/server/storage";
import { companyPrefix } from "@/server/storage/keys";
import { docx, imagePdf, textPdf } from "@/tests/fixtures/documents";
import { resetTestDb, testDb } from "@/tests/integration/db";
import {
  canUpload,
  documentOriginal,
  editBrief,
  loadProjectContext,
  MAX_ACTIVE_DOCUMENTS,
  recordDownload,
  retryBrief,
  setDocumentArchived,
  uploadDocument,
  writeDocument,
} from "./documents";

// Project documents and brief: who can, limits, nothing is deleted, activity log, demo and
// isolation between companies.

const NOW = new Date("2026-12-15T15:00:00Z");

/** In-memory bucket. */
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

describe("who can", () => {
  it("the admin and the project's PM upload and see; the file key is in the company's folder", async () => {
    const storage = new MemoryStorage();
    for (const who of [ctx.admin, ctx.marta]) {
      const result = await uploadDocument(
        dbOf(who),
        storage,
        who,
        aurora,
        { name: "Âmbito.pdf", bytes: await textPdf() },
        NOW,
      );
      expect(result).toMatchObject({ ok: true });
    }
    for (const key of storage.files.keys()) {
      expect(key.startsWith(`${companyPrefix(companyId)}projects/${aurora}/`)).toBe(true);
      expect(key).not.toContain("Âmbito");
    }
    const seen = await loadProjectContext(dbOf(ctx.marta), ctx.marta, aurora);
    expect(seen?.documents.filter((d) => d.name === "Âmbito.pdf")).toHaveLength(2);
  });

  it("rejects another project's PM, the user and another company", async () => {
    const storage = new MemoryStorage();
    const bytes = await textPdf();
    for (const who of [ctx.sofia, ctx.joana, ctx.paulo]) {
      expect(
        await uploadDocument(dbOf(who), storage, who, aurora, { name: "x.pdf", bytes }, NOW),
      ).toEqual({ ok: false, error: "forbidden" });
      expect(await loadProjectContext(dbOf(who), who, aurora)).toBeNull();
      expect(
        await writeDocument(dbOf(who), who, aurora, { title: "Nota", text: "Texto" }, NOW),
      ).toEqual({ ok: false, error: "forbidden" });
    }
    expect(storage.files.size).toBe(0);
    // Sofia is the Portal's PM: there she can.
    expect(await loadProjectContext(dbOf(ctx.sofia), ctx.sofia, portal)).not.toBeNull();
    // And this company's admin cannot reach the other one's project.
    expect(await loadProjectContext(dbOf(ctx.admin), ctx.admin, otherProject)).toBeNull();
  });

  it("another company cannot archive, edit the brief or download", async () => {
    const written = await writeDocument(
      dbOf(ctx.admin),
      ctx.admin,
      portal,
      { title: "Glossário", text: "SLA: acordo de nível de serviço." },
      NOW,
    );
    if (!written.ok) throw new Error("devia escrever");
    const p = ctx.paulo;
    expect(await setDocumentArchived(dbOf(p), p, written.documentId, true, NOW)).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(await editBrief(dbOf(p), p, portal, { baseNumber: 0, text: "x" }, NOW)).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(await documentOriginal(dbOf(p), p, portal, written.documentId)).toBeNull();
  });
});

describe("what is rejected", () => {
  it("a PDF without text and a file that is neither PDF nor Word are not stored", async () => {
    const storage = new MemoryStorage();
    const up = (name: string, bytes: Uint8Array) =>
      uploadDocument(dbOf(ctx.admin), storage, ctx.admin, aurora, { name, bytes }, NOW);
    expect(await up("scan.pdf", await imagePdf())).toEqual({ ok: false, error: "noText" });
    expect(await up("falso.pdf", new TextEncoder().encode("não sou um PDF"))).toEqual({
      ok: false,
      error: "type",
    });
    expect(storage.files.size).toBe(0);
  });

  it("rejects the 21st active document (uploaded, written or restored)", async () => {
    const project = await testDb.project.create({
      data: { companyId, code: "DOC-20", name: "Muitos documentos" },
    });
    const db = dbOf(ctx.admin);
    const ids: string[] = [];
    for (let i = 0; i < MAX_ACTIVE_DOCUMENTS; i++) {
      const r = await writeDocument(db, ctx.admin, project.id, { title: `N${i}`, text: "t" }, NOW);
      if (r.ok) ids.push(r.documentId);
    }
    expect(ids).toHaveLength(MAX_ACTIVE_DOCUMENTS);
    expect(await writeDocument(db, ctx.admin, project.id, { title: "21", text: "t" }, NOW)).toEqual(
      { ok: false, error: "tooMany" },
    );
    const storage = new MemoryStorage();
    expect(
      await uploadDocument(
        db,
        storage,
        ctx.admin,
        project.id,
        { name: "a.docx", bytes: await docx() },
        NOW,
      ),
    ).toEqual({ ok: false, error: "tooMany" });
    expect(storage.files.size).toBe(0);
    // Archiving one makes room; restoring it with 20 active is rejected.
    await setDocumentArchived(db, ctx.admin, ids[0]!, true, NOW);
    await writeDocument(db, ctx.admin, project.id, { title: "novo", text: "t" }, NOW);
    expect(await setDocumentArchived(db, ctx.admin, ids[0]!, false, NOW)).toEqual({
      ok: false,
      error: "tooMany",
    });
  });

  it("nothing is uploaded or written in the demo", async () => {
    const demo = { ...ctx.admin, isDemo: true };
    const storage = new MemoryStorage();
    expect(
      await uploadDocument(
        dbOf(demo),
        storage,
        demo,
        aurora,
        { name: "a.pdf", bytes: await textPdf() },
        NOW,
      ),
    ).toEqual({ ok: false, error: "demoDisabled" });
    expect(await writeDocument(dbOf(demo), demo, aurora, { title: "t", text: "t" }, NOW)).toEqual({
      ok: false,
      error: "demoDisabled",
    });
    expect(storage.files.size).toBe(0);
  });
});

describe("archive, restore and brief", () => {
  it("archiving takes it out of the brief and keeps it; restoring puts it back; everything logged", async () => {
    const project = await testDb.project.create({
      data: { companyId, code: "DOC-AR", name: "Arquivo" },
    });
    const db = dbOf(ctx.admin);
    const r = await writeDocument(
      db,
      ctx.admin,
      project.id,
      { title: "Equipa", text: "Ana: técnica." },
      NOW,
    );
    if (!r.ok) throw new Error("devia escrever");
    const revision = async () =>
      (await testDb.project.findUniqueOrThrow({ where: { id: project.id } })).briefRevision;
    expect(await revision()).toBe(1);
    await setDocumentArchived(db, ctx.admin, r.documentId, true, NOW);
    expect(await revision()).toBe(2);
    const doc = await testDb.projectDocument.findUniqueOrThrow({ where: { id: r.documentId } });
    expect(doc.archivedAt).not.toBeNull();
    expect(doc.text).toBe("Ana: técnica.");
    await setDocumentArchived(db, ctx.admin, r.documentId, false, NOW);
    expect(await revision()).toBe(3);
    const actions = (await testDb.auditLog.findMany({ where: { entityId: r.documentId } })).map(
      (a) => a.action,
    );
    expect(actions.sort()).toEqual([
      "projectDocument.archived",
      "projectDocument.restored",
      "projectDocument.written",
    ]);
    // The documents' text never goes to the log.
    const logged = JSON.stringify(
      await testDb.auditLog.findMany({ where: { entityId: r.documentId } }),
    );
    expect(logged).not.toContain("técnica");
  });

  it("editing the brief creates a new version; two edits at the same time: the second is warned", async () => {
    const project = await testDb.project.create({
      data: { companyId, code: "DOC-ED", name: "Edição" },
    });
    await testDb.projectBrief.create({
      data: {
        companyId,
        projectId: project.id,
        number: 1,
        text: "Da IA",
        sourceIds: [],
        leftOutIds: [],
      },
    });
    const first = await editBrief(
      dbOf(ctx.admin),
      ctx.admin,
      project.id,
      { baseNumber: 1, text: "Do Rui" },
      NOW,
    );
    expect(first).toEqual({ ok: true, number: 2 });
    const second = await editBrief(
      dbOf(ctx.admin),
      ctx.admin,
      project.id,
      { baseNumber: 1, text: "Outra" },
      NOW,
    );
    expect(second).toEqual({ ok: false, error: "conflict" });
    const briefs = await testDb.projectBrief.findMany({
      where: { projectId: project.id },
      orderBy: { number: "asc" },
    });
    expect(briefs.map((b) => [b.number, b.text, b.authorId])).toEqual([
      [1, "Da IA", null],
      [2, "Do Rui", ctx.admin.memberId],
    ]);
    expect((await auditOf("projectBrief.edited")).length).toBeGreaterThan(0);
  });

  it('"Try again" only after the AI gives up', async () => {
    const project = await testDb.project.create({
      data: { companyId, code: "DOC-TR", name: "Tentar", briefState: "FAILED", briefAttempts: 3 },
    });
    expect(await retryBrief(dbOf(ctx.admin), ctx.admin, project.id, NOW)).toEqual({ ok: true });
    expect(await testDb.project.findUniqueOrThrow({ where: { id: project.id } })).toMatchObject({
      briefState: "PENDING",
      briefAttempts: 0,
    });
    expect(await retryBrief(dbOf(ctx.admin), ctx.admin, project.id, NOW)).toEqual({
      ok: false,
      error: "conflict",
    });
  });

  it("downloading the original is logged; a written text has no original", async () => {
    const storage = new MemoryStorage();
    const up = await uploadDocument(
      dbOf(ctx.marta),
      storage,
      ctx.marta,
      aurora,
      { name: "Plano.docx", bytes: await docx() },
      NOW,
    );
    if (!up.ok) throw new Error("devia carregar");
    const doc = await documentOriginal(dbOf(ctx.marta), ctx.marta, aurora, up.documentId);
    expect(doc?.storageKey && storage.files.has(doc.storageKey)).toBe(true);
    // Only the route logs, after finding the file in the bucket.
    expect((await auditOf("projectDocument.downloaded")).map((a) => a.entityId)).not.toContain(
      up.documentId,
    );
    await recordDownload(dbOf(ctx.marta), ctx.marta, doc!);
    expect((await auditOf("projectDocument.downloaded")).at(-1)).toMatchObject({
      entityId: up.documentId,
    });
    // In another project the same document does not exist.
    expect(await documentOriginal(dbOf(ctx.admin), ctx.admin, portal, up.documentId)).toBeNull();
    const text = await writeDocument(
      dbOf(ctx.marta),
      ctx.marta,
      aurora,
      { title: "t", text: "t" },
      NOW,
    );
    if (!text.ok) throw new Error("devia escrever");
    expect(await documentOriginal(dbOf(ctx.marta), ctx.marta, aurora, text.documentId)).toBeNull();
  });
});

describe("log, demo and developer", () => {
  it('uploading and writing are logged; so is "Try again"', async () => {
    const storage = new MemoryStorage();
    const up = await uploadDocument(
      dbOf(ctx.admin),
      storage,
      ctx.admin,
      portal,
      { name: "Contrato.pdf", bytes: await textPdf() },
      NOW,
    );
    const text = await writeDocument(
      dbOf(ctx.admin),
      ctx.admin,
      portal,
      { title: "Notas", text: "Notas do projeto." },
      NOW,
    );
    if (!up.ok || !text.ok) throw new Error("devia guardar");
    expect((await auditOf("projectDocument.uploaded")).map((a) => a.entityId)).toContain(
      up.documentId,
    );
    expect((await auditOf("projectDocument.written")).map((a) => a.entityId)).toContain(
      text.documentId,
    );
    await testDb.project.update({ where: { id: portal }, data: { briefState: "FAILED" } });
    await retryBrief(dbOf(ctx.admin), ctx.admin, portal, NOW);
    expect((await auditOf("projectBrief.retried")).at(-1)).toMatchObject({ entityId: portal });
  });

  it("the demo cannot archive or try again", async () => {
    const demo = { ...ctx.admin, isDemo: true };
    const doc = await testDb.projectDocument.findFirstOrThrow({ where: { projectId: portal } });
    expect(await setDocumentArchived(dbOf(demo), demo, doc.id, true, NOW)).toEqual({
      ok: false,
      error: "demoDisabled",
    });
    expect(await retryBrief(dbOf(demo), demo, portal, NOW)).toEqual({
      ok: false,
      error: "demoDisabled",
    });
  });

  it("the developer cannot reach the project context", async () => {
    const developer = { ...ctx.admin, role: "DEVELOPER" } as unknown as MemberCtx;
    expect(await loadProjectContext(dbOf(developer), developer, aurora)).toBeNull();
    expect(await canUpload(dbOf(developer), developer, aurora)).toBe("forbidden");
  });

  it("stores that the text was cut", async () => {
    const long = Array.from({ length: 4000 }, (_, i) => `Parágrafo ${i} com texto do projeto.`);
    const up = await uploadDocument(
      dbOf(ctx.admin),
      new MemoryStorage(),
      ctx.admin,
      portal,
      { name: "Longo.docx", bytes: await docx(long) },
      NOW,
    );
    if (!up.ok) throw new Error("devia carregar");
    const doc = await testDb.projectDocument.findUniqueOrThrow({ where: { id: up.documentId } });
    expect(doc).toMatchObject({ truncated: true });
    expect(doc.text.length).toBe(150_000);
  });
});
