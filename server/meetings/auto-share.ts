import type { Prisma } from "@/generated/prisma/client";

// Auto-sharing: when a meeting's summary is ready for the first time, the company's active rules
// decide who to share it with. Runs inside the summary's transaction, so only once per meeting (the
// same as "Summary ready"). When the meeting: belongs to a project · has external participants · is
// any meeting. With whom: the project's team, the external participants (by email) and chosen
// people. What: the summary and decisions, always; tasks and transcript, if the rule includes them.
// Those who already have access receive nothing more: attendees, admins, the project's PMs and
// those it was already shared with; nor do external people who already received it by email.
// "Shared by" is whoever sent the assistant. Project chosen after the summary: only that project's
// "belongs to a project" rules, if whoever chose it says yes, and "shared by" is that person.
// Before that, the question shows how many colleagues and external emails will receive it
// (`dryRun`).

export type SharedParts = { summary: boolean; tasks: boolean; transcript: boolean };

/** External emails to send after the transaction, grouped by the included parts. */
export type ExternalShare = { emails: string[]; include: SharedParts };

type Tx = Prisma.TransactionClient;

const merge = (a: SharedParts | undefined, b: SharedParts): SharedParts => ({
  summary: true,
  tasks: (a?.tasks ?? false) || b.tasks,
  transcript: (a?.transcript ?? false) || b.transcript,
});

export type SharingOptions = {
  /** Only the "belongs to a project" rules of the meeting's project (project chosen later). */
  onlyProject?: boolean;
  /** Who shared it (default: whoever sent the assistant). */
  sharedById?: string;
  /** Only count who would receive it, without sharing anything. */
  dryRun?: boolean;
};

export async function applySharingRules(tx: Tx, meetingId: string, options: SharingOptions = {}) {
  const meeting = await tx.meeting.findUniqueOrThrow({
    where: { id: meetingId },
    select: {
      companyId: true,
      projectId: true,
      sentById: true,
      title: true,
      participants: { select: { memberId: true, email: true } },
      shares: { select: { memberId: true } },
      emailShares: { select: { email: true } },
    },
  });
  const { companyId } = meeting;
  const rules = await tx.sharingRule.findMany({
    where: { companyId, enabled: true, ...(options.onlyProject && { kind: "PROJECT" as const }) },
    include: { people: { select: { memberId: true } } },
    orderBy: { createdAt: "asc" },
  });
  if (rules.length === 0) return { memberIds: [] as string[], external: [] as ExternalShare[] };

  // External: participants with an email that belongs to nobody in the company (never by name).
  const emails = [
    ...new Set(
      meeting.participants
        .filter((p) => !p.memberId && p.email)
        .map((p) => p.email!.trim().toLowerCase()),
    ),
  ];
  const ours = new Set(
    (
      await tx.member.findMany({
        where: { companyId, user: { email: { in: emails } } },
        select: { user: { select: { email: true } } },
      })
    ).map((m) => m.user.email.toLowerCase()),
  );
  const externals = emails.filter((e) => !ours.has(e));

  const matching = rules.filter(
    (r) =>
      r.kind === "ALL" ||
      (r.kind === "PROJECT" && !!meeting.projectId && r.projectId === meeting.projectId) ||
      (r.kind === "EXTERNAL" && externals.length > 0),
  );
  if (matching.length === 0) return { memberIds: [], external: [] };

  const team = meeting.projectId
    ? (
        await tx.projectMember.findMany({
          where: { companyId, projectId: meeting.projectId },
          select: { memberId: true },
        })
      ).map((m) => m.memberId)
    : [];

  const forMember = new Map<string, SharedParts>();
  const forEmail = new Map<string, SharedParts>();
  for (const rule of matching) {
    const parts = { summary: true, tasks: rule.includeTasks, transcript: rule.includeTranscript };
    const people = [
      ...rule.people.map((p) => p.memberId),
      ...(rule.kind === "PROJECT" && rule.team ? team : []),
    ];
    for (const id of people) forMember.set(id, merge(forMember.get(id), parts));
    if (rule.externals) {
      for (const email of externals) forEmail.set(email, merge(forEmail.get(email), parts));
    }
  }

  // Those who already see the meeting are left out.
  const managers = meeting.projectId
    ? await tx.projectManager.findMany({
        where: { companyId, projectId: meeting.projectId },
        select: { memberId: true },
      })
    : [];
  const hasAccess = new Set([
    meeting.sentById,
    ...meeting.participants.map((p) => p.memberId).filter((id): id is string => !!id),
    ...meeting.shares.map((s) => s.memberId),
    ...managers.map((m) => m.memberId),
  ]);
  const candidates = await tx.member.findMany({
    where: { companyId, id: { in: [...forMember.keys()] }, status: "ACTIVE" },
    select: { id: true, access: true },
  });
  const recipients = candidates.filter((m) => m.access !== "ADMIN" && !hasAccess.has(m.id));
  const sharedById = options.sharedById ?? meeting.sentById;

  const emailed = new Set(meeting.emailShares.map((s) => s.email.toLowerCase()));
  const groups = new Map<string, ExternalShare>();
  for (const [email, include] of forEmail) {
    if (emailed.has(email)) continue;
    const key = `${include.tasks}:${include.transcript}`;
    const group = groups.get(key) ?? { emails: [], include };
    group.emails.push(email);
    groups.set(key, group);
  }
  const result = { memberIds: recipients.map((r) => r.id), external: [...groups.values()] };
  if (options.dryRun) return result;

  for (const { id } of recipients) {
    const include = forMember.get(id)!;
    await tx.meetingShare.create({
      data: {
        companyId,
        meetingId,
        memberId: id,
        sharedById,
        includeSummary: true,
        includeTasks: include.tasks,
        includeTranscript: include.transcript,
        automatic: true,
      },
    });
  }
  await tx.notification.createMany({
    data: recipients.map(({ id }) => ({
      companyId,
      recipientId: id,
      type: "MEETING_SHARED" as const,
      entityType: "Meeting",
      entityId: meetingId,
      data: { by: sharedById, meeting: meeting.title },
    })),
  });
  return result;
}
