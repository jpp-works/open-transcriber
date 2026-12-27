import { readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { writeSeed } from "@/prisma/seed/write";
import { SimulatedRecallClient } from "@/server/integrations/recall/simulated";
import type { RecallWebhook } from "@/server/integrations/recall/types";
import { resetTestDb, testDb } from "@/tests/integration/db";

// Demo copies (one per visitor, with meetings, summaries and tasks, simulated calendars), "View
// as", 2-hour lifetime and what is blocked on the server: emails, accounts, files and the developer
// panel.

const outbox = join(tmpdir(), `transcriber-demo-${process.pid}.jsonl`);
process.env.EMAIL_OUTBOX_FILE = outbox;

const mocks = vi.hoisted(() => ({ ctx: null as unknown }));
vi.mock("@/server/auth/session", () => ({
  getCtx: async () => mocks.ctx,
  getActionCtx: async () => mocks.ctx,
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
  const { scopeToCompany } = await import("@/server/data/scoped");
  return { prisma: testDb, forCompany: (id: string) => scopeToCompany(testDb, id) };
});

const copies = await import("./copies");
const { touchDemoCopy } = await import("./expiry");
const { loadCtxForUser } = await import("@/server/auth/context");
const { sendEmail } = await import("@/server/email/send");
const { saveMemberAction, resendInviteAction } = await import("@/server/actions/members");
const { saveCompanySettingsAction } = await import("@/server/actions/settings");
const { loadCompanies } = await import("@/server/data/companies");
const { isSimulatedId, recallClient } = await import("@/server/integrations/recall");
const sync = await import("@/server/calendars/sync");
const { tourMeetingId } = await import("@/server/data/meetings");
const { scopeToCompany } = await import("@/server/data/scoped");

// Friday, 13 Nov 2026, 18:00 in Lisbon: the working week is over.
const NOW = new Date("2026-11-13T18:00:00Z");
const now = () => NOW;
const recall: SimulatedRecallClient = new SimulatedRecallClient({
  deliver: async (webhook: RecallWebhook) => {
    if (webhook.event.startsWith("calendar.")) await sync.handleCalendarWebhook(webhook, deps);
  },
  autoplay: false,
  now,
});
const deps = { db: testDb, calendar: recall, now };

let demoId: string;
let adminUserId: string;

beforeAll(async () => {
  await resetTestDb();
  await writeSeed(testDb, { regular: "x", temporary: "y" }, "d@x.test");
  ({ companyId: demoId, adminUserId } = await copies.createDemoCopy(testDb, NOW, deps));
}, 120_000);

afterAll(async () => {
  await testDb.$disconnect();
  await rm(outbox, { force: true });
});

const asAdmin = async () => {
  mocks.ctx = await loadCtxForUser(testDb, adminUserId);
};

describe("demo copy", () => {
  it("the example company with meetings, summaries, tasks and calendars, expiring in 2 h", async () => {
    const company = await testDb.company.findUniqueOrThrow({ where: { id: demoId } });
    expect(company).toMatchObject({ name: "Empresa Exemplo, Lda.", isDemo: true });
    expect(company.demoExpiresAt).toEqual(new Date(NOW.getTime() + 2 * 60 * 60 * 1000));
    const where = { companyId: demoId };
    expect(await testDb.meeting.count({ where: { ...where, status: "READY" } })).toBe(10);
    expect(await testDb.meeting.count({ where: { ...where, status: "FAILED" } })).toBe(1);
    expect(await testDb.task.count({ where })).toBe(15);
    expect(await testDb.sharingRule.count({ where })).toBe(1);
    // "Revisão de proposta": two versions, the 2nd by Marta with a changed decision.
    const review = await testDb.meeting.findFirstOrThrow({
      where: { ...where, title: "Revisão de proposta — cliente Norte" },
      include: { summaryVersions: true, decisions: { orderBy: { position: "asc" } } },
    });
    expect(review.summaryVersions).toHaveLength(2);
    expect(review.decisions.map((d) => d.origin)).toEqual(["AI", "AI", "EDITED"]);
    // This week (already past at 18:00 on Friday), on its planned weekday: Monday.
    expect(review.startAt).toEqual(new Date("2026-11-09T14:00:00Z"));
    // Simulated calendars of the "View as" people (the same event in all three); past events are in
    // the meetings or hidden.
    expect(await testDb.calendarConnection.count({ where })).toBe(3);
    expect(
      await testDb.calendarEvent.count({
        where: { ...where, startAt: { lt: NOW }, meetingId: null, isDeleted: false },
      }),
    ).toBe(0);
    expect(await testDb.calendarEvent.count({ where: { ...where, meetingId: review.id } })).toBe(3);
    // The bell notifications point to the copy's meetings and tasks.
    expect(await testDb.notification.count({ where: { ...where, entityType: "Member" } })).toBe(0);
  });

  it("events linked to a meeting have its project", async () => {
    const events = await testDb.calendarEvent.findMany({
      where: { companyId: demoId, meetingId: { not: null } },
      include: { meeting: { select: { projectId: true } } },
    });
    expect(events.some((e) => e.projectId)).toBe(true);
    expect(events.filter((e) => e.projectId !== e.meeting!.projectId)).toEqual([]);
  });

  it("each visitor has their own copy, with its own emails", async () => {
    const other = await copies.createDemoCopy(testDb, NOW);
    expect(other.companyId).not.toBe(demoId);
    expect(await copies.countDemoCopies(testDb, NOW)).toBe(2);
    const emails = await testDb.user.findMany({
      where: { member: { companyId: { in: [demoId, other.companyId] } } },
      select: { email: true },
    });
    expect(new Set(emails.map((e) => e.email)).size).toBe(emails.length);
    // The developer panel does not show the copies.
    expect((await loadCompanies(NOW)).map((c) => c.id)).not.toContain(demoId);
  });

  it("View as: the person for each role", async () => {
    const people = await Promise.all(
      copies.DEMO_ROLES.map(async (role) => {
        const userId = await copies.demoUserFor(testDb, demoId, role);
        const user = await testDb.user.findUniqueOrThrow({ where: { id: userId! } });
        return user.name;
      }),
    );
    expect(people).toEqual(["Joana Faria", "Marta Silva", "Rui Almeida"]);
  });

  it("guided tour: opens on entry and shows each person's most recent ready meeting", async () => {
    // Nobody in the copy has seen it: it opens by itself on entry (as admin).
    const users = await testDb.user.findMany({
      where: { member: { companyId: demoId } },
      select: { tutorialSeenAt: true },
    });
    expect(users.every((u) => u.tutorialSeenAt === null)).toBe(true);
    // The tests' NOW is in the past: the copy must be within its lifetime for a session to exist.
    await testDb.company.update({
      where: { id: demoId },
      data: { demoExpiresAt: new Date(Date.now() + 60 * 60 * 1000) },
    });
    const db = scopeToCompany(testDb, demoId);
    const titleOf = async (userId: string) => {
      const ctx = await loadCtxForUser(testDb, userId);
      if (ctx?.kind !== "member") throw new Error("no context");
      const id = await tourMeetingId(db, ctx);
      return (await testDb.meeting.findUniqueOrThrow({ where: { id: id! } })).title;
    };
    // The admin sees all: the most recent ready one of the week (Friday, 15:00).
    expect(await titleOf(adminUserId)).toBe("Retrospetiva da equipa");
    // Joana: the most recent one she was in.
    const joana = (await copies.demoUserFor(testDb, demoId, "USER"))!;
    const joanaMember = await testDb.member.findFirstOrThrow({ where: { userId: joana } });
    const title = await titleOf(joana);
    const meeting = await testDb.meeting.findFirstOrThrow({
      where: { companyId: demoId, title },
      include: { participants: true },
    });
    expect(
      meeting.sentById === joanaMember.id ||
        meeting.participants.some((p) => p.memberId === joanaMember.id),
    ).toBe(true);
    // Back to the creation deadline, for the next test.
    await testDb.company.update({
      where: { id: demoId },
      data: { demoExpiresAt: new Date(NOW.getTime() + 2 * 60 * 60 * 1000) },
    });
  });

  it("2 hours unused and the visit ends; the cleanup deletes everything", async () => {
    const later = new Date(NOW.getTime() + 60 * 60 * 1000);
    await touchDemoCopy(testDb, demoId, later);
    const company = await testDb.company.findUniqueOrThrow({ where: { id: demoId } });
    expect(company.demoExpiresAt).toEqual(new Date(later.getTime() + 2 * 60 * 60 * 1000));
    await testDb.company.update({
      where: { id: demoId },
      data: { demoExpiresAt: new Date(Date.now() - 1000) },
    });
    expect(await loadCtxForUser(testDb, adminUserId)).toBeNull();
  });
});

describe("nothing leaves the demo", () => {
  beforeAll(async () => {
    await testDb.company.update({
      where: { id: demoId },
      data: { demoExpiresAt: new Date(Date.now() + 60 * 60 * 1000) },
    });
    await asAdmin();
  });

  it("emails to demo people do not go out", async () => {
    const user = await testDb.user.findUniqueOrThrow({ where: { id: adminUserId } });
    await sendEmail({ to: user.email, subject: "x", text: "x", kind: "test" });
    await sendEmail({ to: "alguem@exemplo.test", subject: "y", text: "y", kind: "test" });
    const sent = (await readFile(outbox, "utf8"))
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(sent.map((e) => e.to)).toEqual(["alguem@exemplo.test"]);
  });

  it("no accounts, invitations or logos are created", async () => {
    expect(
      await saveMemberAction({
        name: "Nova Pessoa",
        email: "nova.pessoa@exemplo.test",
        jobTitle: "Teste",
        access: "USER",
        projectIds: [],
        active: true,
      }),
    ).toEqual({ ok: false, error: "demoDisabled" });
    const invited = await testDb.member.findFirstOrThrow({
      where: { companyId: demoId, status: "INVITED" },
    });
    expect(await resendInviteAction({ id: invited.id })).toEqual({
      ok: false,
      error: "demoDisabled",
    });
    const form = new FormData();
    form.set(
      "values",
      JSON.stringify({
        companyName: "Empresa Exemplo, Lda.",
        showLogo: true,
        defaultLocale: "pt",
        timeZone: "Europe/Lisbon",
      }),
    );
    form.set(
      "logo",
      new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], "l.png"),
    );
    expect(await saveCompanySettingsAction(form)).toEqual({ ok: false, error: "demoDisabled" });
  });

  it("the demo's Recall.ai is always the simulated one", () => {
    expect(recallClient({ demo: true })).toBeInstanceOf(SimulatedRecallClient);
    expect(isSimulatedId("sim-bot-1")).toBe(true);
    expect(isSimulatedId("8c1c1c1c-real")).toBe(false);
  });

  it("the cleanup deletes the expired copies with everything", async () => {
    await testDb.company.updateMany({
      where: { isDemo: true },
      data: { demoExpiresAt: new Date(NOW.getTime() - 1000) },
    });
    expect(await copies.removeExpiredDemoCopies(testDb, NOW)).toBe(2);
    expect(await testDb.company.count({ where: { isDemo: true } })).toBe(0);
    expect(await testDb.meeting.count({ where: { companyId: demoId } })).toBe(0);
    expect(await testDb.user.count({ where: { id: adminUserId } })).toBe(0);
  });
});
