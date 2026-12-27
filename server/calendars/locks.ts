import type { Prisma } from "@/generated/prisma/client";

/**
 * Whoever releases, moves or deletes a calendar meeting, or changes its project, waits for their
 * turn. Always requested BEFORE touching its events: with the same order everywhere, two
 * operations never wait for each other. Released at the end of the transaction.
 */
export async function lockMeeting(
  tx: Pick<Prisma.TransactionClient, "$executeRaw">,
  meetingId: string,
) {
  await tx.$executeRaw`select pg_advisory_xact_lock(hashtext(${`meeting:${meetingId}`}))`;
}
