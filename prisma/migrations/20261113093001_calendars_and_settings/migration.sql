-- CreateEnum
CREATE TYPE "CalendarPlatform" AS ENUM ('GOOGLE', 'MICROSOFT');

-- CreateEnum
CREATE TYPE "CalendarStatus" AS ENUM ('CONNECTING', 'CONNECTED', 'DISCONNECTED');

-- CreateTable
CREATE TABLE "CompanySettings" (
    "companyId" TEXT NOT NULL,
    "botName" TEXT,
    "botJoinMessage" TEXT,
    "waitingRoomMinutes" INTEGER NOT NULL DEFAULT 10,
    "autoJoin" BOOLEAN NOT NULL DEFAULT true,
    "summaryInstructions" TEXT,
    "summaryIncludeDecisions" BOOLEAN NOT NULL DEFAULT true,
    "summaryIncludeTasks" BOOLEAN NOT NULL DEFAULT true,
    "summaryIncludeOpenPoints" BOOLEAN NOT NULL DEFAULT true,
    "summaryLanguage" TEXT,
    "googleCalendarEnabled" BOOLEAN NOT NULL DEFAULT false,
    "microsoftCalendarEnabled" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CompanySettings_pkey" PRIMARY KEY ("companyId")
);

-- CreateTable
CREATE TABLE "CalendarConnection" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "memberId" TEXT,
    "connectedById" TEXT NOT NULL,
    "platform" "CalendarPlatform" NOT NULL,
    "recallCalendarId" TEXT NOT NULL,
    "email" TEXT,
    "status" "CalendarStatus" NOT NULL DEFAULT 'CONNECTING',
    "syncedUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CalendarConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CalendarEvent" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "calendarId" TEXT NOT NULL,
    "recallEventId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "startAt" TIMESTAMP(3) NOT NULL,
    "endAt" TIMESTAMP(3) NOT NULL,
    "meetingUrl" TEXT,
    "organizerEmail" TEXT,
    "attendeeEmails" JSONB NOT NULL DEFAULT '[]',
    "isDeleted" BOOLEAN NOT NULL DEFAULT false,
    "botCancelled" BOOLEAN NOT NULL DEFAULT false,
    "meetingId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CalendarEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CalendarConnection_recallCalendarId_key" ON "CalendarConnection"("recallCalendarId");

-- CreateIndex
CREATE INDEX "CalendarConnection_companyId_memberId_idx" ON "CalendarConnection"("companyId", "memberId");

-- CreateIndex
CREATE UNIQUE INDEX "CalendarConnection_companyId_id_key" ON "CalendarConnection"("companyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "CalendarEvent_recallEventId_key" ON "CalendarEvent"("recallEventId");

-- CreateIndex
CREATE INDEX "CalendarEvent_companyId_calendarId_startAt_idx" ON "CalendarEvent"("companyId", "calendarId", "startAt");

-- CreateIndex
CREATE INDEX "CalendarEvent_companyId_meetingId_idx" ON "CalendarEvent"("companyId", "meetingId");

-- AddForeignKey
ALTER TABLE "CompanySettings" ADD CONSTRAINT "CompanySettings_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CalendarConnection" ADD CONSTRAINT "CalendarConnection_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CalendarConnection" ADD CONSTRAINT "CalendarConnection_companyId_memberId_fkey" FOREIGN KEY ("companyId", "memberId") REFERENCES "Member"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CalendarEvent" ADD CONSTRAINT "CalendarEvent_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CalendarEvent" ADD CONSTRAINT "CalendarEvent_companyId_calendarId_fkey" FOREIGN KEY ("companyId", "calendarId") REFERENCES "CalendarConnection"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CalendarEvent" ADD CONSTRAINT "CalendarEvent_companyId_meetingId_fkey" FOREIGN KEY ("companyId", "meetingId") REFERENCES "Meeting"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
