-- CreateEnum
CREATE TYPE "SummaryState" AS ENUM ('PENDING', 'GENERATING', 'DONE', 'FAILED');

-- CreateEnum
CREATE TYPE "TaskStatus" AS ENUM ('TODO', 'DOING', 'DONE');

-- CreateEnum
CREATE TYPE "DecisionOrigin" AS ENUM ('AI', 'EDITED', 'ADDED');

-- AlterTable
ALTER TABLE "Meeting" ADD COLUMN     "summaryAttempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "summaryState" "SummaryState",
ADD COLUMN     "summaryStateAt" TIMESTAMP(3),
ADD COLUMN     "titleIsDefault" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "SummaryVersion" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "authorId" TEXT,
    "changes" JSONB NOT NULL,
    "paragraphs" JSONB NOT NULL,
    "decisions" JSONB NOT NULL,
    "notes" JSONB NOT NULL DEFAULT '[]',
    "model" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SummaryVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Decision" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "speaker" TEXT,
    "startMs" INTEGER,
    "origin" "DecisionOrigin" NOT NULL DEFAULT 'AI',
    "byId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Decision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Task" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT,
    "dueDate" DATE,
    "notes" TEXT,
    "status" "TaskStatus" NOT NULL DEFAULT 'TODO',
    "projectId" TEXT,
    "meetingId" TEXT,
    "doneAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Task_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SummaryVersion_companyId_meetingId_idx" ON "SummaryVersion"("companyId", "meetingId");

-- CreateIndex
CREATE UNIQUE INDEX "SummaryVersion_meetingId_number_key" ON "SummaryVersion"("meetingId", "number");

-- CreateIndex
CREATE INDEX "Decision_companyId_meetingId_idx" ON "Decision"("companyId", "meetingId");

-- CreateIndex
CREATE UNIQUE INDEX "Decision_meetingId_position_key" ON "Decision"("meetingId", "position");

-- CreateIndex
CREATE INDEX "Task_companyId_ownerId_status_idx" ON "Task"("companyId", "ownerId", "status");

-- CreateIndex
CREATE INDEX "Task_companyId_meetingId_idx" ON "Task"("companyId", "meetingId");

-- CreateIndex
CREATE INDEX "Task_companyId_projectId_idx" ON "Task"("companyId", "projectId");

-- CreateIndex
CREATE UNIQUE INDEX "Task_companyId_id_key" ON "Task"("companyId", "id");

-- AddForeignKey
ALTER TABLE "SummaryVersion" ADD CONSTRAINT "SummaryVersion_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SummaryVersion" ADD CONSTRAINT "SummaryVersion_companyId_meetingId_fkey" FOREIGN KEY ("companyId", "meetingId") REFERENCES "Meeting"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SummaryVersion" ADD CONSTRAINT "SummaryVersion_companyId_authorId_fkey" FOREIGN KEY ("companyId", "authorId") REFERENCES "Member"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Decision" ADD CONSTRAINT "Decision_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Decision" ADD CONSTRAINT "Decision_companyId_meetingId_fkey" FOREIGN KEY ("companyId", "meetingId") REFERENCES "Meeting"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_companyId_ownerId_fkey" FOREIGN KEY ("companyId", "ownerId") REFERENCES "Member"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_companyId_createdById_fkey" FOREIGN KEY ("companyId", "createdById") REFERENCES "Member"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_companyId_projectId_fkey" FOREIGN KEY ("companyId", "projectId") REFERENCES "Project"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_companyId_meetingId_fkey" FOREIGN KEY ("companyId", "meetingId") REFERENCES "Meeting"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
