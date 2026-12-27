-- CreateEnum
CREATE TYPE "DocumentKind" AS ENUM ('PDF', 'DOCX', 'TEXT');

-- CreateEnum
CREATE TYPE "BriefState" AS ENUM ('IDLE', 'PENDING', 'GENERATING', 'FAILED');

-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "briefAttempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "briefRevision" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "briefState" "BriefState" NOT NULL DEFAULT 'IDLE',
ADD COLUMN     "briefStateAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "ProjectDocument" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "kind" "DocumentKind" NOT NULL,
    "name" TEXT NOT NULL,
    "sizeBytes" INTEGER,
    "storageKey" TEXT,
    "text" TEXT NOT NULL,
    "truncated" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archivedAt" TIMESTAMP(3),
    "archivedById" TEXT,

    CONSTRAINT "ProjectDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProjectBrief" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "sourceIds" TEXT[],
    "leftOutIds" TEXT[],
    "authorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProjectBrief_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProjectDocument_companyId_projectId_idx" ON "ProjectDocument"("companyId", "projectId");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectDocument_companyId_id_key" ON "ProjectDocument"("companyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectBrief_companyId_id_key" ON "ProjectBrief"("companyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectBrief_companyId_projectId_number_key" ON "ProjectBrief"("companyId", "projectId", "number");

-- AddForeignKey
ALTER TABLE "ProjectDocument" ADD CONSTRAINT "ProjectDocument_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectDocument" ADD CONSTRAINT "ProjectDocument_companyId_projectId_fkey" FOREIGN KEY ("companyId", "projectId") REFERENCES "Project"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectDocument" ADD CONSTRAINT "ProjectDocument_companyId_createdById_fkey" FOREIGN KEY ("companyId", "createdById") REFERENCES "Member"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectDocument" ADD CONSTRAINT "ProjectDocument_companyId_archivedById_fkey" FOREIGN KEY ("companyId", "archivedById") REFERENCES "Member"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectBrief" ADD CONSTRAINT "ProjectBrief_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectBrief" ADD CONSTRAINT "ProjectBrief_companyId_projectId_fkey" FOREIGN KEY ("companyId", "projectId") REFERENCES "Project"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectBrief" ADD CONSTRAINT "ProjectBrief_companyId_authorId_fkey" FOREIGN KEY ("companyId", "authorId") REFERENCES "Member"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

