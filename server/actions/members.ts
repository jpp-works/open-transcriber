"use server";

import { randomUUID } from "node:crypto";
import * as z from "zod";
import { getPathname } from "@/i18n/navigation";
import type { AppLocale } from "@/i18n/routing";
import { memberSchema } from "@/lib/schemas/members";
import { auth } from "@/server/auth/better-auth";
import { ctxCan, type MemberCtx } from "@/server/auth/context";
import { getActionCtx } from "@/server/auth/session";
import { temporaryPassword } from "@/server/auth/temporary-password";
import { audit, changes } from "@/server/data/audit";
import { forCompany, prisma } from "@/server/data/db";
import type { ScopedDb } from "@/server/data/scoped";
import { sendEmail } from "@/server/email/send";
import { invitationEmail } from "@/server/email/templates";

// Admin › Users: create and edit people and resend the invitation. Admin only. Every write goes
// into the activity log. The authentication account (User, Account) does not belong to a company
// and is written with the general client; everything else with the client scoped to the session's
// company.

export type MemberError =
  | "invalidInput"
  | "emailTaken"
  | "stillPm"
  | "lastAdmin"
  | "self"
  | "notFound"
  | "notInvited"
  | "demoDisabled"
  | "generic";

export type MemberResult = { ok: true; id: string } | { ok: false; error: MemberError };

async function adminCtx(): Promise<MemberCtx | null> {
  const ctx = await getActionCtx();
  if (!ctx || ctx.kind !== "member" || !ctxCan(ctx, "management.access")) return null;
  return ctx;
}

/** The link to the sign-in screen, in the email's language. */
function signInUrl(locale: AppLocale) {
  return `${process.env.BETTER_AUTH_URL ?? ""}${getPathname({ href: "/sign-in", locale })}`;
}

const toLocale = (value: string): AppLocale => (value === "en" ? "en" : "pt");

/** Is there another active admin besides this person? */
async function otherActiveAdmin(db: ScopedDb, memberId: string) {
  return (
    (await db.member.count({
      where: { access: "ADMIN", status: "ACTIVE", id: { not: memberId } },
    })) > 0
  );
}

type Tx = Parameters<Parameters<ScopedDb["$transaction"]>[0]>[0];

/**
 * This person's project teams become `projectIds`. Projects where they are PM are left out (shown
 * ticked and fixed in the panel; managed in the Projects tab), and only the company's projects
 * count.
 */
async function syncTeams(tx: Tx, companyId: string, memberId: string, projectIds: string[]) {
  const [valid, pm, current] = await Promise.all([
    tx.project.findMany({ where: { id: { in: projectIds } }, select: { id: true } }),
    tx.projectManager.findMany({ where: { memberId }, select: { projectId: true } }),
    tx.projectMember.findMany({ where: { memberId }, select: { projectId: true } }),
  ]);
  const pmIds = new Set(pm.map((p) => p.projectId));
  const wanted = new Set(valid.map((p) => p.id).filter((id) => !pmIds.has(id)));
  const have = new Set(current.map((p) => p.projectId));
  const added = [...wanted].filter((id) => !have.has(id));
  const removed = [...have].filter((id) => !wanted.has(id));
  if (removed.length > 0) {
    await tx.projectMember.deleteMany({ where: { memberId, projectId: { in: removed } } });
  }
  if (added.length > 0) {
    await tx.projectMember.createMany({
      data: added.map((projectId) => ({ companyId, projectId, memberId })),
    });
  }
  return { added, removed };
}

const saveSchema = memberSchema.extend({ id: z.string().min(1).optional() });

/** Create (with an emailed invitation) or edit a person. */
export async function saveMemberAction(input: unknown): Promise<MemberResult> {
  const ctx = await adminCtx();
  if (!ctx) return { ok: false, error: "generic" };
  const parsed = saveSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalidInput" };
  const values = parsed.data;
  const db = forCompany(ctx.companyId);

  // The email is unique across the whole platform (one person, one company).
  const taken = await prisma.user.findUnique({ where: { email: values.email } });
  if (!values.id) {
    // The demo creates no real accounts and sends no invitations.
    if (ctx.isDemo) return { ok: false, error: "demoDisabled" };
    if (taken) return { ok: false, error: "emailTaken" };
    return createMember(ctx, db, values);
  }

  const member = await db.member.findFirst({
    where: { id: values.id },
    include: { user: true, _count: { select: { managedProjects: true } } },
  });
  if (!member) return { ok: false, error: "notFound" };
  // In the demo the email does not change: "email already exists" would tell visitors that the
  // person has an account on the platform.
  if (ctx.isDemo && values.email !== member.user.email) return { ok: false, error: "demoDisabled" };
  if (taken && taken.id !== member.userId) return { ok: false, error: "emailTaken" };

  // Safeguards.
  const losesPm = values.access === "USER" && member.access !== "USER";
  if (losesPm && member._count.managedProjects > 0) return { ok: false, error: "stillPm" };
  const deactivating = !values.active && member.status !== "INACTIVE";
  if (deactivating && member.id === ctx.memberId) return { ok: false, error: "self" };
  const leavesAdmins =
    member.access === "ADMIN" &&
    member.status === "ACTIVE" &&
    (values.access !== "ADMIN" || !values.active);
  if (leavesAdmins && !(await otherActiveAdmin(db, member.id))) {
    return { ok: false, error: "lastAdmin" };
  }

  // Activating someone inactive restores the previous state: active if they had already signed in.
  const status = !values.active
    ? "INACTIVE"
    : member.status === "INACTIVE"
      ? member.user.mustChangePassword
        ? "INVITED"
        : "ACTIVE"
      : member.status;

  const diff = changes(
    {
      name: member.user.name,
      email: member.user.email,
      jobTitle: member.jobTitle,
      access: member.access,
      status: member.status,
    },
    {
      name: values.name,
      email: values.email,
      jobTitle: values.jobTitle,
      access: values.access,
      status,
    },
  );

  await prisma.user.update({
    where: { id: member.userId },
    data: { name: values.name, email: values.email },
  });
  await db.$transaction(async (tx) => {
    await tx.member.update({
      where: { id: member.id },
      data: { jobTitle: values.jobTitle, access: values.access, status },
    });
    const teams = await syncTeams(tx, ctx.companyId, member.id, values.projectIds);
    if (diff.changed || teams.added.length > 0 || teams.removed.length > 0) {
      await audit(tx, ctx, {
        entityType: "Member",
        entityId: member.id,
        action: "member.updated",
        before: diff.before,
        after: {
          ...(diff.after as object),
          ...(teams.added.length > 0 && { addedToProjects: teams.added }),
          ...(teams.removed.length > 0 && { removedFromProjects: teams.removed }),
        },
      });
    }
  });
  // Deactivating ends the open sessions.
  if (status === "INACTIVE" && member.status !== "INACTIVE") {
    await prisma.session.deleteMany({ where: { userId: member.userId } });
  }
  return { ok: true, id: member.id };
}

async function createMember(
  ctx: MemberCtx,
  db: ScopedDb,
  values: z.infer<typeof saveSchema>,
): Promise<MemberResult> {
  const company = await db.company.findFirstOrThrow({ select: { defaultLocale: true } });
  // Anyone signing in for the first time uses the company's default language (so does the
  // invitation).
  const locale = toLocale(company.defaultLocale);
  const password = temporaryPassword();
  const hash = await (await auth.$context).password.hash(password);
  const userId = randomUUID();

  await prisma.user.create({
    data: {
      id: userId,
      name: values.name,
      email: values.email,
      emailVerified: false,
      mustChangePassword: true,
      locale,
    },
  });
  await prisma.account.create({
    data: { id: randomUUID(), accountId: userId, providerId: "credential", userId, password: hash },
  });
  const member = await db.$transaction(async (tx) => {
    const created = await tx.member.create({
      data: {
        companyId: ctx.companyId,
        userId,
        jobTitle: values.jobTitle,
        access: values.access,
        status: "INVITED",
      },
    });
    const teams = await syncTeams(tx, ctx.companyId, created.id, values.projectIds);
    await audit(tx, ctx, {
      entityType: "Member",
      entityId: created.id,
      action: "member.created",
      after: {
        name: values.name,
        email: values.email,
        jobTitle: values.jobTitle,
        access: values.access,
        projects: teams.added,
      },
    });
    return created;
  });

  await sendEmail(
    await invitationEmail(values.email, locale, {
      company: ctx.companyName,
      inviter: ctx.name,
      temporaryPassword: password,
      signInUrl: signInUrl(locale),
    }),
  );
  return { ok: true, id: member.id };
}

/**
 * Resend the invitation to someone who has not signed in yet: a new temporary password, by email,
 * in their language; the previous one stops working and the sessions end.
 */
export async function resendInviteAction(input: unknown): Promise<MemberResult> {
  const ctx = await adminCtx();
  const parsed = z.object({ id: z.string().min(1) }).safeParse(input);
  if (!ctx) return { ok: false, error: "generic" };
  if (!parsed.success) return { ok: false, error: "invalidInput" };
  if (ctx.isDemo) return { ok: false, error: "demoDisabled" };
  const db = forCompany(ctx.companyId);
  const member = await db.member.findFirst({
    where: { id: parsed.data.id },
    include: { user: true },
  });
  if (!member) return { ok: false, error: "notFound" };
  if (member.status !== "INVITED") return { ok: false, error: "notInvited" };

  const password = temporaryPassword();
  const hash = await (await auth.$context).password.hash(password);
  const updated = await prisma.account.updateMany({
    where: { userId: member.userId, providerId: "credential" },
    data: { password: hash },
  });
  if (updated.count === 0) {
    await prisma.account.create({
      data: {
        id: randomUUID(),
        accountId: member.userId,
        providerId: "credential",
        userId: member.userId,
        password: hash,
      },
    });
  }
  await prisma.user.update({ where: { id: member.userId }, data: { mustChangePassword: true } });
  await prisma.session.deleteMany({ where: { userId: member.userId } });
  await audit(db, ctx, {
    entityType: "Member",
    entityId: member.id,
    action: "member.inviteResent",
  });

  const locale = toLocale(member.user.locale);
  await sendEmail(
    await invitationEmail(member.user.email, locale, {
      company: ctx.companyName,
      inviter: ctx.name,
      temporaryPassword: password,
      signInUrl: signInUrl(locale),
    }),
  );
  return { ok: true, id: member.id };
}
