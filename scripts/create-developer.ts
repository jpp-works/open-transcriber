// Developer account from .env (pnpm developer:create): DEVELOPER_EMAIL and, optionally,
// DEVELOPER_NAME. Shows the temporary password once; first access asks for a new one. Running it
// again resets the password (and ends the sessions).
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client";
import { upsertDeveloperAccount } from "../server/jobs/developer-account";

const email = process.env.DEVELOPER_EMAIL?.trim();
if (!email) {
  console.error("DEVELOPER_EMAIL is missing from .env (see .env.example).");
  process.exit(1);
}

const db = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

async function main(email: string) {
  try {
    const result = await upsertDeveloperAccount(db, {
      email,
      name: process.env.DEVELOPER_NAME?.trim() || "Developer",
    });
    if (!result.ok) {
      console.error(`${email} already belongs to someone in a company; use another email.`);
      process.exitCode = 1;
    } else {
      console.log(
        `${result.created ? "Developer account created" : "Developer account password reset"}: ${email}`,
      );
      console.log(`Temporary password (shown only now): ${result.temporaryPassword}`);
      console.log("On first access the app asks for a new password.");
    }
  } finally {
    await db.$disconnect();
  }
}

void main(email);
