-- CreateTable
CREATE TABLE "MeetingShare" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "sharedById" TEXT NOT NULL,
    "includeSummary" BOOLEAN NOT NULL,
    "includeTasks" BOOLEAN NOT NULL,
    "includeTranscript" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MeetingShare_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailShare" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "sharedById" TEXT NOT NULL,
    "includeSummary" BOOLEAN NOT NULL,
    "includeTasks" BOOLEAN NOT NULL,
    "includeTranscript" BOOLEAN NOT NULL,
    "versionNumber" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmailShare_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MeetingShare_companyId_memberId_idx" ON "MeetingShare"("companyId", "memberId");

-- CreateIndex
CREATE UNIQUE INDEX "MeetingShare_meetingId_memberId_key" ON "MeetingShare"("meetingId", "memberId");

-- CreateIndex
CREATE INDEX "EmailShare_companyId_meetingId_idx" ON "EmailShare"("companyId", "meetingId");

-- AddForeignKey
ALTER TABLE "MeetingShare" ADD CONSTRAINT "MeetingShare_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeetingShare" ADD CONSTRAINT "MeetingShare_companyId_meetingId_fkey" FOREIGN KEY ("companyId", "meetingId") REFERENCES "Meeting"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeetingShare" ADD CONSTRAINT "MeetingShare_companyId_memberId_fkey" FOREIGN KEY ("companyId", "memberId") REFERENCES "Member"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeetingShare" ADD CONSTRAINT "MeetingShare_companyId_sharedById_fkey" FOREIGN KEY ("companyId", "sharedById") REFERENCES "Member"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailShare" ADD CONSTRAINT "EmailShare_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailShare" ADD CONSTRAINT "EmailShare_companyId_meetingId_fkey" FOREIGN KEY ("companyId", "meetingId") REFERENCES "Meeting"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailShare" ADD CONSTRAINT "EmailShare_companyId_sharedById_fkey" FOREIGN KEY ("companyId", "sharedById") REFERENCES "Member"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
