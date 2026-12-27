import { execSync } from "node:child_process";
import { rm } from "node:fs/promises";
import { E2E_OUTBOX } from "./constants";

// Before the end-to-end tests: seeded test database (in a tsx process, because the Prisma client is
// ESM) and a clean email outbox. Never touches the development database: prepare-db uses
// TEST_DATABASE_URL and refuses databases without "_test".
export default async function globalSetup() {
  execSync("pnpm exec tsx tests/e2e/prepare-db.mts", { stdio: "inherit" });
  await rm(E2E_OUTBOX, { force: true });
}
