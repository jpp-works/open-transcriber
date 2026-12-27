import "server-only";
import type { PrismaClient } from "@/generated/prisma/client";
import { effectiveSettings } from "./defaults";

/** Company settings (Admin › Assistant and integrations), with the defaults. */
export async function loadSettings(
  db: Pick<PrismaClient, "company" | "companySettings">,
  companyId: string,
) {
  const [company, settings] = await Promise.all([
    db.company.findUniqueOrThrow({
      where: { id: companyId },
      select: { name: true, defaultLocale: true },
    }),
    db.companySettings.findUnique({ where: { companyId } }),
  ]);
  return effectiveSettings(company, settings);
}
