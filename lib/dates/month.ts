import { todayInLisbon } from "./day";

/** Start of the current month in Lisbon, in UTC (e.g. 1 Nov 2026, 00:00 in Lisbon). */
export function startOfMonthInLisbon(now: Date = new Date()): Date {
  const [year, month] = todayInLisbon(now).split("-").map(Number) as [number, number];
  // Midnight in Lisbon: UTC+0 in winter, UTC+1 in summer.
  const guess = new Date(Date.UTC(year, month - 1, 1));
  const lisbonHour = Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Lisbon",
      hour: "2-digit",
      hourCycle: "h23",
    }).format(guess),
  );
  return new Date(guess.getTime() - lisbonHour * 3600_000);
}
