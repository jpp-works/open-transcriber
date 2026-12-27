import { describe, expect, it } from "vitest";
import { addDays, isIsoDate, startOfMonthInLisbon, todayInLisbon } from ".";

describe("calendar days", () => {
  it("addDays crosses months, years and the clock change", () => {
    expect(addDays("2026-12-03", 30)).toBe("2027-01-02");
    expect(addDays("2026-03-28", 2)).toBe("2026-03-30");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("isIsoDate only accepts dates that exist", () => {
    expect(isIsoDate("2026-02-28")).toBe(true);
    expect(isIsoDate("2026-02-30")).toBe(false);
    expect(isIsoDate("12/11/2026")).toBe(false);
  });

  it("start of the month in Lisbon, in winter and summer", () => {
    expect(startOfMonthInLisbon(new Date("2026-11-12T15:00:00Z")).toISOString()).toBe(
      "2026-11-01T00:00:00.000Z",
    );
    expect(startOfMonthInLisbon(new Date("2026-07-12T15:00:00Z")).toISOString()).toBe(
      "2026-06-30T23:00:00.000Z",
    );
  });

  it("todayInLisbon uses the Lisbon day, not the server's", () => {
    expect(todayInLisbon(new Date("2026-11-12T23:30:00Z"))).toBe("2026-11-12");
    expect(todayInLisbon(new Date("2026-07-12T23:30:00Z"))).toBe("2026-07-13");
  });
});
