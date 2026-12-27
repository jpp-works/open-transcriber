// Example data for development (pnpm db:seed). Only runs on a database without companies and never
// in production: it deletes nothing. To seed again, reset the database first (pnpm exec prisma
// migrate reset).
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { hashPassword } from "better-auth/crypto";
import { PrismaClient } from "../generated/prisma/client";
import { COMPANY, OTHER_COMPANY, PEOPLE, PROJECTS } from "./seed/example-company";
import { writeSeed } from "./seed/write";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is empty: fill it in .env (.env.example explains it).`);
  return value;
}

async function main() {
  if (process.env.NODE_ENV === "production") {
    throw new Error("The seed is for development only: it never runs in production.");
  }
  const regular = required("SEED_PASSWORD");
  const temporary = required("SEED_TEMP_PASSWORD");
  const developerEmail = required("DEVELOPER_EMAIL");

  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
  });
  try {
    const existing = await db.company.count();
    if (existing > 0) {
      console.log(`Seed: the database already has ${existing} company(ies); nothing was changed.`);
      return;
    }
    // scrypt is slow on purpose: computed once per password.
    const hashes = {
      regular: await hashPassword(regular),
      temporary: await hashPassword(temporary),
    };
    await writeSeed(db, hashes, developerEmail);
    console.log(
      `Seed: ${COMPANY.name} (${Object.keys(PEOPLE).length} people, ${PROJECTS.length} projects), ` +
        `${OTHER_COMPANY.name} and the developer account (${developerEmail}).`,
    );
  } finally {
    await db.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
