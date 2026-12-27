import { describe, expect, it } from "vitest";
import {
  dueState,
  formatDueDay,
  formatDuration,
  formatLastSeen,
  formatLongDate,
  formatMeetingDay,
  formatShortDate,
  formatStamp,
  formatTime,
  formatWhen,
} from "./dates";

// The "now" of these notifications: Thursday, 12 Nov 2026, 15:00 in Lisbon.
const NOW = new Date("2026-11-12T15:00:00Z");

describe("formatWhen (bell)", () => {
  it("now, minutes and hours within the day", () => {
    expect(formatWhen(new Date("2026-11-12T14:59:30Z"), "pt", NOW)).toBe("Agora");
    expect(formatWhen(new Date("2026-11-12T14:55:00Z"), "pt", NOW)).toBe("Há 5 minutos");
    expect(formatWhen(new Date("2026-11-12T14:00:00Z"), "pt", NOW)).toBe("Há 1 hora");
    expect(formatWhen(new Date("2026-11-12T12:00:00Z"), "pt", NOW)).toBe("Há 3 horas");
    expect(formatWhen(new Date("2026-11-12T14:00:00Z"), "en", NOW)).toBe("1 hour ago");
  });

  it("yesterday", () => {
    expect(formatWhen(new Date("2026-11-11T09:00:00Z"), "pt", NOW)).toBe("Ontem");
    expect(formatWhen(new Date("2026-11-11T09:00:00Z"), "en", NOW)).toBe("Yesterday");
  });

  it("before yesterday: weekday and date", () => {
    expect(formatWhen(new Date("2026-11-10T16:00:00Z"), "pt", NOW)).toBe("Ter, 10 nov");
    expect(formatWhen(new Date("2026-11-10T16:00:00Z"), "en", NOW)).toBe("Tue, 10 Nov");
    expect(formatWhen(new Date("2025-11-10T16:00:00Z"), "pt", NOW)).toBe("Seg, 10 nov 2025");
  });

  it("uses the company's time zone to decide the day", () => {
    // 23:30 on the 10th in Lisbon is already the 11th in Tokyo.
    const late = new Date("2026-11-10T23:30:00Z");
    expect(formatWhen(late, "pt", NOW, "Europe/Lisbon")).toBe("Ter, 10 nov");
    expect(formatWhen(late, "pt", NOW, "Asia/Tokyo")).toBe("Qua, 11 nov");
  });
});

describe("formatShortDate", () => {
  it("no year in the current year; with the year in others", () => {
    expect(formatShortDate(new Date("2026-11-10T12:00:00Z"), "pt", NOW)).toBe("10 nov");
    expect(formatShortDate(new Date("2025-11-10T12:00:00Z"), "en", NOW)).toBe("10 Nov 2025");
  });
});

describe("developer panel", () => {
  it("formatLongDate: date with the year", () => {
    expect(formatLongDate("2026-12-03", "pt")).toBe("3 dez 2026");
    expect(formatLongDate("2026-12-03", "en")).toBe("3 Dec 2026");
  });

  it("formatLastSeen: today and yesterday with the time; before that, the date", () => {
    expect(formatLastSeen(new Date("2026-11-12T10:42:00Z"), "pt", NOW)).toBe("Hoje, 10:42");
    expect(formatLastSeen(new Date("2026-11-11T18:05:00Z"), "pt", NOW)).toBe("Ontem, 18:05");
    expect(formatLastSeen(new Date("2026-11-11T18:05:00Z"), "en", NOW)).toBe("Yesterday, 18:05");
    expect(formatLastSeen(new Date("2026-10-27T09:00:00Z"), "pt", NOW)).toBe("27 out 2026");
  });

  it("formatDuration: hours and minutes", () => {
    expect(formatDuration(0)).toBe("0 h");
    expect(formatDuration(45)).toBe("45 min");
    expect(formatDuration(80)).toBe("1 h 20 min");
    expect(formatDuration(720)).toBe("12 h");
  });
});

describe("meeting and due dates", () => {
  const at = new Date("2026-11-09T14:00:00Z");
  it("meeting day and time in the company's time zone", () => {
    expect(formatMeetingDay(at, "pt")).toBe("seg, 9 nov 2026");
    expect(formatMeetingDay(at, "en")).toBe("Mon, 9 Nov 2026");
    expect(formatTime(at, "pt")).toBe("14:00");
    expect(formatTime(at, "pt", "America/New_York")).toBe("09:00");
  });

  it("due dates: weekday and date; the year only when it is not the current one", () => {
    expect(formatDueDay("2026-11-20", "pt", "2026-11-13")).toBe("sex, 20 nov");
    expect(formatDueDay("2026-11-20", "en", "2026-11-13")).toBe("Fri, 20 Nov");
    expect(formatDueDay("2027-01-08", "pt", "2026-11-13")).toBe("sex, 8 jan 2027");
  });

  it("due date status", () => {
    expect(dueState("2026-11-12", "2026-11-13")).toBe("overdue");
    expect(dueState("2026-11-13", "2026-11-13")).toBe("today");
    expect(dueState("2026-11-14", "2026-11-13")).toBe("tomorrow");
    expect(dueState("2026-11-20", "2026-11-13")).toBe("later");
  });
});

describe("when a version was made", () => {
  const now = new Date("2026-11-13T18:30:00Z");
  it("today, yesterday and then the day", () => {
    expect(formatStamp(new Date("2026-11-13T18:05:00Z"), "pt", now)).toBe("hoje, 18:05");
    expect(formatStamp(new Date("2026-11-12T09:12:00Z"), "pt", now)).toBe("ontem, 09:12");
    expect(formatStamp(new Date("2026-11-10T09:12:00Z"), "pt", now)).toBe("ter, 10 nov, 09:12");
    expect(formatStamp(new Date("2026-11-13T18:05:00Z"), "en", now)).toBe("today, 18:05");
  });
});
