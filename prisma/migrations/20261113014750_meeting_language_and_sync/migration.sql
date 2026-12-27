-- AlterTable
ALTER TABLE "Meeting" ADD COLUMN     "language" TEXT;

-- AlterTable
ALTER TABLE "MeetingBot" ADD COLUMN     "lastSyncedAt" TIMESTAMP(3);
