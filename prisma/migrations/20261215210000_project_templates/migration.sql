-- CreateTable
CREATE TABLE "ProjectTemplate" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "storageKey" TEXT NOT NULL,
    "fields" TEXT[],
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archivedAt" TIMESTAMP(3),
    "archivedById" TEXT,

    CONSTRAINT "ProjectTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProjectTemplate_companyId_projectId_idx" ON "ProjectTemplate"("companyId", "projectId");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectTemplate_companyId_id_key" ON "ProjectTemplate"("companyId", "id");

-- AddForeignKey
ALTER TABLE "ProjectTemplate" ADD CONSTRAINT "ProjectTemplate_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectTemplate" ADD CONSTRAINT "ProjectTemplate_companyId_projectId_fkey" FOREIGN KEY ("companyId", "projectId") REFERENCES "Project"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectTemplate" ADD CONSTRAINT "ProjectTemplate_companyId_createdById_fkey" FOREIGN KEY ("companyId", "createdById") REFERENCES "Member"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectTemplate" ADD CONSTRAINT "ProjectTemplate_companyId_archivedById_fkey" FOREIGN KEY ("companyId", "archivedById") REFERENCES "Member"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Only one active template per project (written by hand: Prisma does not generate partial indexes).
CREATE UNIQUE INDEX "ProjectTemplate_active_key" ON "ProjectTemplate"("companyId", "projectId") WHERE "archivedAt" IS NULL;
