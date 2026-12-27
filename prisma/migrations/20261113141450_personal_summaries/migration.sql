-- CreateTable
CREATE TABLE "PersonalSummary" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "content" JSONB NOT NULL,
    "language" TEXT NOT NULL,
    "model" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PersonalSummary_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PersonalSummary_companyId_memberId_idx" ON "PersonalSummary"("companyId", "memberId");

-- CreateIndex
CREATE UNIQUE INDEX "PersonalSummary_meetingId_memberId_key" ON "PersonalSummary"("meetingId", "memberId");

-- AddForeignKey
ALTER TABLE "PersonalSummary" ADD CONSTRAINT "PersonalSummary_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PersonalSummary" ADD CONSTRAINT "PersonalSummary_companyId_meetingId_fkey" FOREIGN KEY ("companyId", "meetingId") REFERENCES "Meeting"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PersonalSummary" ADD CONSTRAINT "PersonalSummary_companyId_memberId_fkey" FOREIGN KEY ("companyId", "memberId") REFERENCES "Member"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
