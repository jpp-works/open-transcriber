import "server-only";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { scopeToCompany } from "./scoped";

// A single instance per process. In development, hot reload reloads this module, so it is kept on
// globalThis to avoid opening too many connections.
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

function createClient() {
  const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
  return new PrismaClient({ adapter });
}

/**
 * Unscoped client: only for authentication, platform (developer) and system jobs. A company's data
 * is always read with `forCompany`.
 */
export const prisma = globalForPrisma.prisma ?? createClient();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;

/** Company-scoped client. The companyId always comes from the session, never from the request. */
export function forCompany(companyId: string) {
  return scopeToCompany(prisma, companyId);
}
