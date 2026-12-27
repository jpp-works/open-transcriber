// Runs with tsx, like prepare-db. The Calendar only shows Monday to Friday: moves a test company's
// meetings to the Monday of the same week, so the test gives the same result on any day. Only runs
// on the test database.
import "dotenv/config";
import { testDb } from "../integration/db.ts";

if (!process.env.TEST_DATABASE_URL?.includes("_test")) {
  throw new Error("to-monday only runs on the test database.");
}
const emailDomain = process.argv[2];
if (!emailDomain) throw new Error("The test company's email domain is missing.");

const DAY = 24 * 60 * 60 * 1000;
const meetings = await testDb.meeting.findMany({
  where: { startAt: { not: null }, sentBy: { user: { email: { endsWith: `@${emailDomain}` } } } },
});
if (meetings.length === 0) throw new Error(`No recorded meetings in ${emailDomain}.`);
for (const { id, startAt, endAt } of meetings) {
  const back = ((startAt!.getDay() || 7) - 1) * DAY;
  await testDb.meeting.update({
    where: { id },
    data: {
      startAt: new Date(startAt!.getTime() - back),
      endAt: endAt && new Date(endAt.getTime() - back),
    },
  });
}
await testDb.$disconnect();
