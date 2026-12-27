import type { PrismaClient } from "@/generated/prisma/client";

/**
 * The operations that delete a company with all its data, its people's accounts (and sessions) and
 * the activity log, to run in a transaction. Tables are deleted from the dependent ones to those
 * they depend on (the keys are Restrict). Any new company table must be added here (the test in
 * jobs.int.test.ts confirms nothing is left).
 */
export async function deleteCompanyOperations(db: PrismaClient, companyId: string) {
  const where = { companyId };
  const members = await db.member.findMany({ where, select: { userId: true } });
  return [
    db.personalSummary.deleteMany({ where }),
    db.calendarEvent.deleteMany({ where }),
    db.calendarConnection.deleteMany({ where }),
    db.companySettings.deleteMany({ where }),
    db.sharingRulePerson.deleteMany({ where }),
    db.sharingRule.deleteMany({ where }),
    db.emailShare.deleteMany({ where }),
    db.meetingShare.deleteMany({ where }),
    db.task.deleteMany({ where }),
    db.decision.deleteMany({ where }),
    db.summaryVersion.deleteMany({ where }),
    db.transcriptSegment.deleteMany({ where }),
    db.meetingParticipant.deleteMany({ where }),
    db.participantAlias.deleteMany({ where }),
    db.meetingBot.deleteMany({ where }),
    db.meeting.deleteMany({ where }),
    db.notification.deleteMany({ where }),
    db.projectTemplate.deleteMany({ where }),
    db.projectBrief.deleteMany({ where }),
    db.projectDocument.deleteMany({ where }),
    db.projectMember.deleteMany({ where }),
    db.projectManager.deleteMany({ where }),
    db.project.deleteMany({ where }),
    db.auditLog.deleteMany({ where }),
    db.member.deleteMany({ where }),
    // Sessions, credentials and codes go with the account (onDelete: Cascade).
    db.user.deleteMany({ where: { id: { in: members.map((m) => m.userId) } } }),
    db.company.delete({ where: { id: companyId } }),
  ];
}
