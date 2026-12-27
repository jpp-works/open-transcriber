-- CreateEnum
CREATE TYPE "MeetingStatus" AS ENUM ('SCHEDULED', 'WAITING_ROOM', 'RECORDING', 'PROCESSING', 'READY', 'FAILED');

-- CreateEnum
CREATE TYPE "MeetingPlatform" AS ENUM ('TEAMS', 'GOOGLE_MEET', 'ZOOM');

-- CreateEnum
CREATE TYPE "MeetingSource" AS ENUM ('LINK', 'CALENDAR', 'INVITE');

-- CreateTable
CREATE TABLE "Meeting" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "projectId" TEXT,
    "title" TEXT NOT NULL,
    "platform" "MeetingPlatform" NOT NULL,
    "meetingUrl" TEXT NOT NULL,
    "source" "MeetingSource" NOT NULL DEFAULT 'LINK',
    "status" "MeetingStatus" NOT NULL DEFAULT 'SCHEDULED',
    "failureCode" TEXT,
    "sentById" TEXT NOT NULL,
    "startAt" TIMESTAMP(3),
    "endAt" TIMESTAMP(3),
    "recordedSeconds" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Meeting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MeetingBot" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "recallBotId" TEXT NOT NULL,
    "recallRecordingId" TEXT,
    "recallTranscriptId" TEXT,
    "status" "MeetingStatus" NOT NULL DEFAULT 'SCHEDULED',
    "lastCode" TEXT,
    "lastSubCode" TEXT,
    "sentById" TEXT NOT NULL,
    "recordingStartedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "mediaDeletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MeetingBot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MeetingParticipant" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT,
    "isHost" BOOLEAN NOT NULL DEFAULT false,
    "memberId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MeetingParticipant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TranscriptSegment" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "speaker" TEXT NOT NULL,
    "startMs" INTEGER NOT NULL,
    "endMs" INTEGER NOT NULL,
    "text" TEXT NOT NULL,

    CONSTRAINT "TranscriptSegment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecallEvent" (
    "id" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "botId" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RecallEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Meeting_companyId_status_idx" ON "Meeting"("companyId", "status");

-- CreateIndex
CREATE INDEX "Meeting_companyId_createdAt_idx" ON "Meeting"("companyId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Meeting_companyId_id_key" ON "Meeting"("companyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "MeetingBot_recallBotId_key" ON "MeetingBot"("recallBotId");

-- CreateIndex
CREATE INDEX "MeetingBot_companyId_meetingId_idx" ON "MeetingBot"("companyId", "meetingId");

-- CreateIndex
CREATE UNIQUE INDEX "MeetingBot_companyId_id_key" ON "MeetingBot"("companyId", "id");

-- CreateIndex
CREATE INDEX "MeetingParticipant_companyId_meetingId_idx" ON "MeetingParticipant"("companyId", "meetingId");

-- CreateIndex
CREATE INDEX "MeetingParticipant_companyId_memberId_idx" ON "MeetingParticipant"("companyId", "memberId");

-- CreateIndex
CREATE INDEX "TranscriptSegment_companyId_meetingId_idx" ON "TranscriptSegment"("companyId", "meetingId");

-- CreateIndex
CREATE UNIQUE INDEX "TranscriptSegment_meetingId_position_key" ON "TranscriptSegment"("meetingId", "position");

-- CreateIndex
CREATE INDEX "RecallEvent_receivedAt_idx" ON "RecallEvent"("receivedAt");

-- AddForeignKey
ALTER TABLE "Meeting" ADD CONSTRAINT "Meeting_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Meeting" ADD CONSTRAINT "Meeting_companyId_projectId_fkey" FOREIGN KEY ("companyId", "projectId") REFERENCES "Project"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Meeting" ADD CONSTRAINT "Meeting_companyId_sentById_fkey" FOREIGN KEY ("companyId", "sentById") REFERENCES "Member"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeetingBot" ADD CONSTRAINT "MeetingBot_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeetingBot" ADD CONSTRAINT "MeetingBot_companyId_meetingId_fkey" FOREIGN KEY ("companyId", "meetingId") REFERENCES "Meeting"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeetingBot" ADD CONSTRAINT "MeetingBot_companyId_sentById_fkey" FOREIGN KEY ("companyId", "sentById") REFERENCES "Member"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeetingParticipant" ADD CONSTRAINT "MeetingParticipant_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeetingParticipant" ADD CONSTRAINT "MeetingParticipant_companyId_meetingId_fkey" FOREIGN KEY ("companyId", "meetingId") REFERENCES "Meeting"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MeetingParticipant" ADD CONSTRAINT "MeetingParticipant_companyId_memberId_fkey" FOREIGN KEY ("companyId", "memberId") REFERENCES "Member"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TranscriptSegment" ADD CONSTRAINT "TranscriptSegment_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TranscriptSegment" ADD CONSTRAINT "TranscriptSegment_companyId_meetingId_fkey" FOREIGN KEY ("companyId", "meetingId") REFERENCES "Meeting"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Integrity constraints Prisma cannot express (written by hand).
ALTER TABLE "Meeting" ADD CONSTRAINT "Meeting_title_check" CHECK (btrim("title") <> '');
ALTER TABLE "Meeting" ADD CONSTRAINT "Meeting_recordedSeconds_check" CHECK ("recordedSeconds" >= 0);
ALTER TABLE "TranscriptSegment" ADD CONSTRAINT "TranscriptSegment_times_check"
  CHECK ("startMs" >= 0 AND "endMs" >= "startMs");
