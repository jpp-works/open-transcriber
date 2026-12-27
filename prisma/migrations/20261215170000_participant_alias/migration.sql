-- CreateEnum
CREATE TYPE "ParticipantMatch" AS ENUM ('EMAIL', 'NAME', 'ALIAS', 'MANUAL');

-- AlterTable
ALTER TABLE "MeetingParticipant" ADD COLUMN     "aliasId" TEXT,
ADD COLUMN     "matchedBy" "ParticipantMatch";

-- CreateTable
CREATE TABLE "ParticipantAlias" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "rejected" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMP(3),
    "removedById" TEXT,

    CONSTRAINT "ParticipantAlias_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ParticipantAlias_companyId_name_idx" ON "ParticipantAlias"("companyId", "name");

-- CreateIndex
CREATE INDEX "ParticipantAlias_companyId_memberId_idx" ON "ParticipantAlias"("companyId", "memberId");

-- CreateIndex
CREATE UNIQUE INDEX "ParticipantAlias_companyId_id_key" ON "ParticipantAlias"("companyId", "id");

-- CreateIndex
CREATE INDEX "MeetingParticipant_companyId_aliasId_idx" ON "MeetingParticipant"("companyId", "aliasId");

-- AddForeignKey
ALTER TABLE "MeetingParticipant" ADD CONSTRAINT "MeetingParticipant_companyId_aliasId_fkey" FOREIGN KEY ("companyId", "aliasId") REFERENCES "ParticipantAlias"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ParticipantAlias" ADD CONSTRAINT "ParticipantAlias_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ParticipantAlias" ADD CONSTRAINT "ParticipantAlias_companyId_memberId_fkey" FOREIGN KEY ("companyId", "memberId") REFERENCES "Member"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

