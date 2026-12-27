-- When the person saw the guided tour (null = opens by itself on the next access).
ALTER TABLE "User" ADD COLUMN "tutorialSeenAt" TIMESTAMP(3);
