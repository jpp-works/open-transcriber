// Runs with tsx (the generated Prisma client is ESM; Playwright's setup is CommonJS). Test database
// migrated, empty and with the seed data, passwords included.
import "dotenv/config";
import { hashPassword } from "better-auth/crypto";
import { seedDeveloper, seedExampleCompany, writeSeed } from "../../prisma/seed/write.ts";
import { prepareTestDatabase } from "../integration/global-setup.ts";
import { resetTestDb, testDb } from "../integration/db.ts";
import {
  E2E_DOMAINS,
  PANEL_DEVELOPER,
  SHORT_PASSWORD_DOMAIN,
  SUSPENDED_DOMAIN,
  TUTORIAL_DOMAIN,
} from "./constants.ts";
import { DEVELOPER_EMAIL, PASSWORD, SHORT_PASSWORD, TEMP_PASSWORD } from "./passwords.ts";

await prepareTestDatabase();
await resetTestDb();
const hashes = {
  regular: await hashPassword(PASSWORD),
  temporary: await hashPassword(TEMP_PASSWORD),
};
await writeSeed(testDb, hashes, DEVELOPER_EMAIL);
for (const emailDomain of Object.values(E2E_DOMAINS)) {
  await testDb.$transaction((tx) => seedExampleCompany(tx, hashes, { emailDomain }));
}
await testDb.$transaction((tx) =>
  seedExampleCompany(tx, hashes, { emailDomain: TUTORIAL_DOMAIN, tutorialSeen: false }),
);
await testDb.$transaction((tx) =>
  seedExampleCompany(tx, hashes, { emailDomain: SUSPENDED_DOMAIN, status: "SUSPENDED" }),
);
const short = { ...hashes, regular: await hashPassword(SHORT_PASSWORD) };
await testDb.$transaction((tx) =>
  seedExampleCompany(tx, short, { emailDomain: SHORT_PASSWORD_DOMAIN }),
);
await testDb.$transaction((tx) => seedDeveloper(tx, PANEL_DEVELOPER, hashes.regular));
await testDb.$disconnect();
console.log("Test database ready for the end-to-end tests.");
