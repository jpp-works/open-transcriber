import { randomUUID } from "node:crypto";
import type { CompanyStatus, Prisma, PrismaClient } from "../../generated/prisma/client";
import {
  COMPANY,
  NOTIFICATIONS,
  EMAIL_DOMAIN,
  OTHER_COMPANY,
  PEOPLE,
  PROJECTS,
  type PersonKey,
  type SeedPerson,
} from "./example-company";

// Writes the example data into an empty database, in a single transaction. Used by the development
// seed, by the tests (passwords arrive already hashed) and by each visitor's demo copy
// (server/demo, with demo-content.ts).

export type SeedHashes = {
  /** Password of those who have already signed in. */
  regular: string;
  /** Temporary password of those invited (forces them to set a new one). */
  temporary: string;
};

export type Tx = Prisma.TransactionClient;

/** Person with a login (Better Auth, "credential" account) and a place in a company. */
async function createPerson(
  tx: Tx,
  hashes: SeedHashes,
  companyId: string,
  person: SeedPerson & { email: string },
  tutorialSeenAt: Date | null,
) {
  const invited = person.status === "INVITED";
  const user = await tx.user.create({
    data: {
      id: randomUUID(),
      name: person.name,
      email: person.email,
      emailVerified: !invited,
      // Whoever is invited signs in with the temporary password and must change it.
      mustChangePassword: invited,
      tutorialSeenAt,
    },
  });
  await tx.account.create({
    data: {
      id: randomUUID(),
      accountId: user.id,
      providerId: "credential",
      userId: user.id,
      password: invited ? hashes.temporary : hashes.regular,
    },
  });
  return tx.member.create({
    data: {
      companyId,
      userId: user.id,
      jobTitle: person.jobTitle,
      access: person.access,
      status: person.status,
    },
  });
}

/**
 * The example company. The end-to-end tests create copies on other domains (one per test file,
 * because each sign-in cancels the same person's previous code).
 */
export async function seedExampleCompany(
  tx: Tx,
  hashes: SeedHashes,
  {
    emailDomain = EMAIL_DOMAIN,
    status = "ACTIVE",
    now = new Date(),
    demoExpiresAt,
    tutorialSeen = demoExpiresAt === undefined,
  }: {
    emailDomain?: string;
    status?: CompanyStatus;
    now?: Date;
    /** A visitor's demo copy (server/demo): deleted from this time on. */
    demoExpiresAt?: Date;
    /**
     * Guided tour already seen: the seed and the tests do not open it by themselves (it is under
     * "View tutorial"); in the demo it opens on entry.
     */
    tutorialSeen?: boolean;
  } = {},
) {
  const demo = demoExpiresAt !== undefined;
  const company = await tx.company.create({
    data: {
      ...COMPANY,
      name:
        emailDomain === EMAIL_DOMAIN || demo ? COMPANY.name : `${COMPANY.name} (${emailDomain})`,
      status,
      isDemo: demo,
      demoExpiresAt: demoExpiresAt ?? null,
    },
  });
  const members = {} as Record<PersonKey, { id: string }>;
  for (const key of Object.keys(PEOPLE) as PersonKey[]) {
    const person = PEOPLE[key];
    members[key] = await createPerson(
      tx,
      hashes,
      company.id,
      {
        ...person,
        email: `${person.email}@${emailDomain}`,
      },
      tutorialSeen ? now : null,
    );
  }
  for (const project of PROJECTS) {
    const created = await tx.project.create({
      data: {
        companyId: company.id,
        code: project.code,
        name: project.name,
        client: project.client,
      },
    });
    const link = (key: PersonKey) => ({
      companyId: company.id,
      projectId: created.id,
      memberId: members[key].id,
    });
    await tx.projectManager.createMany({ data: project.pms.map(link) });
    await tx.projectMember.createMany({ data: project.members.map(link) });
  }
  await tx.notification.createMany({
    data: NOTIFICATIONS.map((n) => {
      const createdAt = new Date(now.getTime() - n.ago);
      return {
        companyId: company.id,
        recipientId: members[n.recipient].id,
        type: n.type,
        // In the demo, demo-content.ts links them to the meetings and tasks; otherwise, to the
        // person.
        entityType: "Member",
        entityId: members[n.recipient].id,
        data: {
          ...(n.by && { by: members[n.by].id }),
          ...(n.meeting && { meeting: n.meeting }),
          ...(n.task && { task: n.task }),
          ...(n.note && { note: n.note }),
          ...(n.reason && { reason: n.reason, minutes: 10 }),
        },
        createdAt,
        readAt: n.read ? createdAt : null,
      };
    }),
  });
  return { ...company, memberIds: members };
}

async function seedOtherCompany(tx: Tx, hashes: SeedHashes) {
  const company = await tx.company.create({
    data: { name: OTHER_COMPANY.name, status: "ACTIVE" },
  });
  const admin = await createPerson(
    tx,
    hashes,
    company.id,
    {
      ...OTHER_COMPANY.admin,
      email: `${OTHER_COMPANY.admin.email}@${OTHER_COMPANY.domain}`,
      access: "ADMIN",
      status: "ACTIVE",
    },
    new Date(),
  );
  const project = await tx.project.create({
    data: { companyId: company.id, ...OTHER_COMPANY.project },
  });
  await tx.projectManager.create({
    data: { companyId: company.id, projectId: project.id, memberId: admin.id },
  });
  return company;
}

export async function seedDeveloper(tx: Tx, email: string, hash: string) {
  const user = await tx.user.create({
    data: {
      id: randomUUID(),
      name: "Developer",
      email: email.toLowerCase(),
      emailVerified: true,
      isDeveloper: true,
      mustChangePassword: false,
    },
  });
  await tx.account.create({
    data: {
      id: randomUUID(),
      accountId: user.id,
      providerId: "credential",
      userId: user.id,
      password: hash,
    },
  });
}

export async function writeSeed(
  db: PrismaClient,
  hashes: SeedHashes,
  developerEmail: string,
  now: Date = new Date(),
) {
  return db.$transaction(
    async (tx) => {
      const example = await seedExampleCompany(tx, hashes, { now });
      const other = await seedOtherCompany(tx, hashes);
      await seedDeveloper(tx, developerEmail, hashes.regular);
      return { exampleId: example.id, otherId: other.id };
    },
    { timeout: 60_000 },
  );
}
