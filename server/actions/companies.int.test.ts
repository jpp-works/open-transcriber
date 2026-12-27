import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { addDays, todayInLisbon } from "@/lib/dates";
import { EMAIL_DOMAIN, OTHER_COMPANY } from "@/prisma/seed/example-company";
import { writeSeed } from "@/prisma/seed/write";
import { resetTestDb, testDb } from "@/tests/integration/db";

// Developer panel: create companies with the first admin, resend the invitation, and suspend,
// reactivate and close with the emailed code.

const mocks = vi.hoisted(() => ({
  ctx: null as unknown,
  sent: [] as { kind: string; to: string; text: string; subject: string }[],
}));
vi.mock("@/server/auth/session", () => ({
  getCtx: async () => mocks.ctx,
  getActionCtx: async () => mocks.ctx,
}));
vi.mock("@/server/email/send", () => ({
  sendEmail: async (email: { kind: string; to: string; text: string; subject: string }) => {
    mocks.sent.push(email);
  },
}));
vi.mock("@/server/auth/better-auth", () => ({
  AUTH_ERRORS: {},
  auth: { $context: Promise.resolve({ password: { hash: async (p: string) => `hash:${p}` } }) },
}));
vi.mock("@/i18n/navigation", () => ({
  getPathname: ({ href, locale }: { href: string; locale: string }) => `/${locale}${href}`,
}));
vi.mock("@/server/data/db", async () => {
  const { testDb } = await import("@/tests/integration/db");
  return { prisma: testDb };
});

const actions = await import("./companies");
const { createCompanyAction, resendAdminInviteAction } = actions;
const { loadCompanies } = await import("@/server/data/companies");

const byName = async (name: string) => (await loadCompanies()).find((c) => c.name === name)!;
const DEVELOPER_EMAIL = "developer@transcriber.test";

let developerId: string;
const asDeveloper = (locale = "pt") => {
  mocks.ctx = {
    kind: "developer",
    role: "DEVELOPER",
    userId: developerId,
    locale,
    name: "Developer",
    email: DEVELOPER_EMAIL,
  };
};

beforeAll(async () => {
  await resetTestDb();
  await writeSeed(testDb, { regular: "x", temporary: "y" }, DEVELOPER_EMAIL);
  developerId = (await testDb.user.findUniqueOrThrow({ where: { email: DEVELOPER_EMAIL } })).id;
}, 120_000);

beforeEach(() => {
  asDeveloper();
  mocks.sent = [];
});

afterAll(async () => {
  await testDb.$disconnect();
});

describe("list of companies", () => {
  it("the seeded ones, with admin, active users, invitations and recorded hours", async () => {
    const example = await byName("Empresa Exemplo, Lda.");
    expect(example).toMatchObject({
      status: "ACTIVE",
      admin: { name: "Rui Almeida", email: `rui.almeida@${EMAIL_DOMAIN}` },
      // Rui, Marta, Sofia, Joana and Tiago; Inês is invited and Luís inactive.
      activeUsers: 5,
      invites: 1,
      recordedMinutesThisMonth: 0,
    });
    expect(await byName(OTHER_COMPANY.name)).toMatchObject({ activeUsers: 1, invites: 0 });
  });
});

describe("new company", () => {
  it("creates the company being set up with the default language and the first admin", async () => {
    const result = await createCompanyAction({
      companyName: "Estruturas do Norte, Lda.",
      defaultLocale: "pt",
      adminName: "Rita Sousa",
      adminEmail: " Rita.Sousa@Estruturas-Norte.test ",
    });
    expect(result).toMatchObject({ ok: true });
    const id = (result as { id: string }).id;

    expect((await loadCompanies()).find((c) => c.id === id)).toMatchObject({
      name: "Estruturas do Norte, Lda.",
      status: "SETUP",
      admin: { name: "Rita Sousa", email: "rita.sousa@estruturas-norte.test" },
      activeUsers: 0,
      invites: 1,
      lastSeenAt: null,
    });
    expect(await testDb.company.findUniqueOrThrow({ where: { id } })).toMatchObject({
      defaultLocale: "pt",
      timeZone: "Europe/Lisbon",
      showLogo: false,
    });
    const admin = await testDb.member.findFirstOrThrow({
      where: { companyId: id },
      include: { user: true },
    });
    expect(admin).toMatchObject({
      access: "ADMIN",
      status: "INVITED",
      jobTitle: "Administrador",
      user: { mustChangePassword: true, locale: "pt" },
    });
    expect(mocks.sent).toHaveLength(1);
    expect(mocks.sent[0]).toMatchObject({
      kind: "companyAdmin",
      to: "rita.sousa@estruturas-norte.test",
      subject: "A sua empresa no transcriber · Estruturas do Norte, Lda.",
    });
    expect(
      await testDb.auditLog.count({
        where: { companyId: id, action: "company.created", actorUserId: developerId },
      }),
    ).toBe(1);
  });

  it("in English: the admin and the invitation follow the company's language, not the developer's", async () => {
    asDeveloper("pt");
    const result = await createCompanyAction({
      companyName: "Northern Structures",
      defaultLocale: "en",
      adminName: "Sam Lee",
      adminEmail: "sam@northern.test",
    });
    const id = (result as { id: string }).id;
    const admin = await testDb.member.findFirstOrThrow({
      where: { companyId: id },
      include: { user: true },
    });
    expect(admin).toMatchObject({ jobTitle: "Administrator", user: { locale: "en" } });
    expect(mocks.sent[0]!.subject).toBe("Your company on transcriber · Northern Structures");
  });

  it("email already used on the platform, invalid data and developer only", async () => {
    expect(
      await createCompanyAction({
        companyName: "Outra",
        defaultLocale: "pt",
        adminName: "Rui",
        adminEmail: `RUI.ALMEIDA@${EMAIL_DOMAIN}`,
      }),
    ).toEqual({ ok: false, error: "emailTaken" });
    expect(
      await createCompanyAction({
        companyName: "",
        defaultLocale: "pt",
        adminName: "X",
        adminEmail: "x@y.test",
      }),
    ).toEqual({ ok: false, error: "invalidInput" });
    expect(
      await createCompanyAction({
        companyName: "Y",
        defaultLocale: "fr",
        adminName: "Y",
        adminEmail: "y@y.test",
      }),
    ).toEqual({ ok: false, error: "invalidInput" });
    mocks.ctx = { kind: "member", role: "ADMIN" };
    expect(
      await createCompanyAction({
        companyName: "Y",
        defaultLocale: "pt",
        adminName: "Y",
        adminEmail: "y@y.test",
      }),
    ).toEqual({ ok: false, error: "forbidden" });
    expect(mocks.sent).toHaveLength(0);
  });
});

describe("resend invitation", () => {
  it("only while being set up: a new temporary password for the admin", async () => {
    const norte = await byName("Estruturas do Norte, Lda.");
    expect(await resendAdminInviteAction({ companyId: norte.id })).toMatchObject({ ok: true });
    const account = await testDb.account.findFirstOrThrow({
      where: { user: { email: "rita.sousa@estruturas-norte.test" }, providerId: "credential" },
      include: { user: true },
    });
    expect(account.password).toMatch(/^hash:/);
    expect(account.user.mustChangePassword).toBe(true);
    expect(mocks.sent[0]).toMatchObject({
      kind: "companyAdmin",
      to: "rita.sousa@estruturas-norte.test",
    });

    const example = await byName("Empresa Exemplo, Lda.");
    expect(await resendAdminInviteAction({ companyId: example.id })).toEqual({
      ok: false,
      error: "notSetup",
    });
  });
});

describe("suspend, reactivate and close", () => {
  it("suspending ends the sessions; reactivating makes it active again", async () => {
    const other = await byName(OTHER_COMPANY.name);
    const admin = await testDb.user.findFirstOrThrow({
      where: { email: `${OTHER_COMPANY.admin.email}@${OTHER_COMPANY.domain}` },
    });
    await testDb.session.create({
      data: {
        id: "s-outra",
        token: "t-outra",
        userId: admin.id,
        expiresAt: new Date("2030-01-01"),
      },
    });
    expect(
      await actions.suspendCompanyAction({
        companyId: other.id,
        code: await codeFor("suspend", other.id),
      }),
    ).toMatchObject({ ok: true });
    expect(await byName(OTHER_COMPANY.name)).toMatchObject({
      status: "SUSPENDED",
      suspendedAt: expect.any(Date),
    });
    expect(await testDb.session.count({ where: { userId: admin.id } })).toBe(0);
    expect(await actions.suspendCompanyAction({ companyId: other.id, code: "000000" })).toEqual({
      ok: false,
      error: "invalidState",
    });

    expect(
      await actions.reactivateCompanyAction({
        companyId: other.id,
        code: await codeFor("reactivate", other.id),
      }),
    ).toMatchObject({ ok: true });
    expect(await byName(OTHER_COMPANY.name)).toMatchObject({ status: "ACTIVE", suspendedAt: null });
    expect(
      await testDb.auditLog.count({
        where: {
          companyId: other.id,
          action: { in: ["company.suspended", "company.reactivated"] },
        },
      }),
    ).toBe(2);
  });

  it("closing asks for the name and schedules deletion in 30 days", async () => {
    const norte = await byName("Estruturas do Norte, Lda.");
    expect(
      await actions.closeCompanyAction({
        companyId: norte.id,
        confirmName: "Estruturas",
        code: "0",
      }),
    ).toEqual({ ok: false, error: "confirmMismatch" });
    expect(
      await actions.closeCompanyAction({
        companyId: norte.id,
        confirmName: " Estruturas do Norte, Lda. ",
        code: await codeFor("close", norte.id),
      }),
    ).toMatchObject({ ok: true });
    expect(await byName("Estruturas do Norte, Lda.")).toMatchObject({
      status: "CLOSING",
      deletionScheduledAt: new Date(`${addDays(todayInLisbon(), 30)}T00:00:00Z`),
    });
    // Nobody has signed in: reactivating returns it to "Being set up".
    expect(
      await actions.reactivateCompanyAction({
        companyId: norte.id,
        code: await codeFor("reactivate", norte.id),
      }),
    ).toMatchObject({ ok: true });
    expect(await byName("Estruturas do Norte, Lda.")).toMatchObject({
      status: "SETUP",
      deletionScheduledAt: null,
    });
  });

  it("developer only", async () => {
    const other = await byName(OTHER_COMPANY.name);
    mocks.ctx = { kind: "member", role: "ADMIN" };
    expect(await actions.suspendCompanyAction({ companyId: other.id, code: "000000" })).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(
      await actions.requestCompanyCodeAction({ companyId: other.id, action: "suspend" }),
    ).toEqual({ ok: false, error: "forbidden" });
  });
});

describe("emailed code before suspending, reactivating and closing", () => {
  it("without the right code nothing happens; the email says the action and the company", async () => {
    const other = await byName(OTHER_COMPANY.name);
    expect(await actions.suspendCompanyAction({ companyId: other.id, code: "" })).toEqual({
      ok: false,
      error: "noCode",
    });
    expect(
      await actions.requestCompanyCodeAction({ companyId: other.id, action: "reactivate" }),
    ).toEqual({ ok: false, error: "invalidState" });
    const code = await codeFor("suspend", other.id);
    const email = mocks.sent.at(-1)!;
    expect(email).toMatchObject({ kind: "actionCode", to: DEVELOPER_EMAIL });
    expect(email.subject).toBe(`${code} é o código para suspender ${OTHER_COMPANY.name}`);
    const wrong = code === "000000" ? "111111" : "000000";
    expect(await actions.suspendCompanyAction({ companyId: other.id, code: wrong })).toEqual({
      ok: false,
      error: "wrongCode",
    });
    expect(await byName(OTHER_COMPANY.name)).toMatchObject({ status: "ACTIVE" });
    // The suspend code does not work for closing.
    expect(
      await actions.closeCompanyAction({
        companyId: other.id,
        confirmName: OTHER_COMPANY.name,
        code,
      }),
    ).toEqual({ ok: false, error: "noCode" });
    expect(await actions.suspendCompanyAction({ companyId: other.id, code })).toMatchObject({
      ok: true,
    });
  });
});

/** Requests the code like the panel does and reads it from the email sent. */
async function codeFor(action: "suspend" | "reactivate" | "close", companyId: string) {
  expect(await actions.requestCompanyCodeAction({ companyId, action })).toMatchObject({ ok: true });
  const email = mocks.sent.at(-1)!;
  expect(email.kind).toBe("actionCode");
  return email.text.match(/\b\d{6}\b/)![0];
}
