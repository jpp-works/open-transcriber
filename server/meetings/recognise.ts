import type { ParticipantMatch, PrismaClient } from "@/generated/prisma/client";
import { nameKey } from "@/lib/format/names";

// Recognising colleagues among the participants: by email, when it comes; without an email, by full
// name, only when a single colleague has that name and nobody said "this name is not this
// colleague"; finally, by the company's stored link. The name beats the stored link so nobody gets
// a colleague's meetings by linking that name to themselves. A participant with an email that is
// not a colleague's is external: never recognised by name.

export type Incoming = { name: string; email: string | null };
export type Recognised = {
  memberId: string | null;
  matchedBy: ParticipantMatch | null;
  aliasId: string | null;
};

type Db = Pick<PrismaClient, "member" | "participantAlias">;

const NONE: Recognised = { memberId: null, matchedBy: null, aliasId: null };

export async function recogniseParticipants(
  db: Db,
  companyId: string,
  participants: Incoming[],
  /** Links made by hand in this meeting earlier (original name → colleague), which stay. */
  manual: Map<string, string> = new Map(),
): Promise<Recognised[]> {
  const emails = participants.map((p) => p.email).filter((e): e is string => !!e);
  const byEmail = new Map(
    emails.length
      ? (
          await db.member.findMany({
            where: { companyId, user: { email: { in: emails } } },
            select: { id: true, user: { select: { email: true } } },
          })
        ).map((m) => [m.user.email, m.id])
      : [],
  );

  const keys = [...new Set(participants.filter((p) => !p.email).map((p) => nameKey(p.name)))];
  const saved = keys.length
    ? await db.participantAlias.findMany({
        where: {
          companyId,
          name: { in: keys },
          removedAt: null,
          member: { status: { not: "INACTIVE" } },
        },
        select: { id: true, name: true, memberId: true, rejected: true },
        orderBy: { createdAt: "asc" },
      })
    : [];
  const aliases = new Map(saved.filter((a) => !a.rejected).map((a) => [a.name, a]));
  const rejected = new Set(saved.filter((a) => a.rejected).map((a) => `${a.name}|${a.memberId}`));

  // Colleagues by full name: only active and invited ones; two with the same name do not count.
  const byName = new Map<string, string | null>();
  if (keys.length) {
    const colleagues = await db.member.findMany({
      where: { companyId, status: { in: ["ACTIVE", "INVITED"] } },
      select: { id: true, user: { select: { name: true } } },
    });
    for (const c of colleagues) {
      const key = nameKey(c.user.name);
      byName.set(key, byName.has(key) ? null : c.id);
    }
  }

  return participants.map((p) => {
    if (p.email) {
      const memberId = byEmail.get(p.email);
      return memberId ? { memberId, matchedBy: "EMAIL", aliasId: null } : NONE;
    }
    const kept = manual.get(p.name);
    if (kept) return { memberId: kept, matchedBy: "MANUAL", aliasId: null };
    const key = nameKey(p.name);
    const memberId = byName.get(key);
    if (memberId && !rejected.has(`${key}|${memberId}`)) {
      return { memberId, matchedBy: "NAME", aliasId: null };
    }
    const alias = aliases.get(key);
    return alias ? { memberId: alias.memberId, matchedBy: "ALIAS", aliasId: alias.id } : NONE;
  });
}
