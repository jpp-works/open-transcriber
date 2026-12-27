// Runs with tsx, like prepare-db. Leaves a test account as seeded for the sign-in limit (clean
// counts and the original password): in CI a failing test is retried, and the account was still
// locked. Only runs on the test database.
import "dotenv/config";
import { createHash } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { testDb } from "../integration/db.ts";
import { PASSWORD } from "./passwords.ts";

if (!process.env.TEST_DATABASE_URL?.includes("_test")) {
  throw new Error("unlock-code only runs on the test database.");
}
const email = process.argv[2];
if (!email) throw new Error("The test account's email is missing.");

const { id } = await testDb.user.findUniqueOrThrow({ where: { email } });
await testDb.rateLimit.deleteMany({
  where: {
    key: {
      in: [
        `code-attempt:${id}`,
        `code-send:${id}`,
        `login-failed:${email}`,
        `reset-request:${createHash("sha256").update(email).digest("hex")}`,
      ],
    },
  },
});
await testDb.account.updateMany({
  where: { userId: id, providerId: "credential" },
  data: { password: await hashPassword(PASSWORD) },
});
await testDb.$disconnect();
