-- CreateEnum
CREATE TYPE "SharingRuleKind" AS ENUM ('PROJECT', 'EXTERNAL', 'ALL');

-- AlterTable
ALTER TABLE "EmailShare" ADD COLUMN     "automatic" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "MeetingShare" ADD COLUMN     "automatic" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "SharingRule" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "kind" "SharingRuleKind" NOT NULL,
    "projectId" TEXT,
    "team" BOOLEAN NOT NULL DEFAULT false,
    "externals" BOOLEAN NOT NULL DEFAULT false,
    "includeTasks" BOOLEAN NOT NULL DEFAULT false,
    "includeTranscript" BOOLEAN NOT NULL DEFAULT false,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SharingRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SharingRulePerson" (
    "companyId" TEXT NOT NULL,
    "ruleId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,

    CONSTRAINT "SharingRulePerson_pkey" PRIMARY KEY ("ruleId","memberId")
);

-- CreateIndex
CREATE INDEX "SharingRule_companyId_idx" ON "SharingRule"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "SharingRule_companyId_id_key" ON "SharingRule"("companyId", "id");

-- CreateIndex
CREATE INDEX "SharingRulePerson_companyId_memberId_idx" ON "SharingRulePerson"("companyId", "memberId");

-- AddForeignKey
ALTER TABLE "SharingRule" ADD CONSTRAINT "SharingRule_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SharingRule" ADD CONSTRAINT "SharingRule_companyId_projectId_fkey" FOREIGN KEY ("companyId", "projectId") REFERENCES "Project"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SharingRulePerson" ADD CONSTRAINT "SharingRulePerson_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SharingRulePerson" ADD CONSTRAINT "SharingRulePerson_companyId_ruleId_fkey" FOREIGN KEY ("companyId", "ruleId") REFERENCES "SharingRule"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SharingRulePerson" ADD CONSTRAINT "SharingRulePerson_companyId_memberId_fkey" FOREIGN KEY ("companyId", "memberId") REFERENCES "Member"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
