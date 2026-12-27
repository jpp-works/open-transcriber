import "server-only";
import { prisma } from "@/server/data/db";
import { recallClient } from "@/server/integrations/recall";
import type { CalendarDeps } from "./sync";

// The calendars with the app's database and Recall.ai (real or simulated). In the demo, always the
// simulated one.
export const calendarDeps = (options: { demo?: boolean } = {}): CalendarDeps => ({
  db: prisma,
  calendar: recallClient(options),
  now: () => new Date(),
});
