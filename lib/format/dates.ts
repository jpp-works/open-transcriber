import type { AppLocale } from "@/i18n/routing";
import type { IsoDate } from "@/lib/dates";
import { intlLocale } from "./locale";

// Dates in the company's time zone (Admin → Settings). Intl in pt-PT writes "26/11" with month:
// "short" and "terça" with weekday: "short", so the parts are joined by hand.

export const DEFAULT_TIME_ZONE = "Europe/Lisbon";

function parts(date: Date, locale: AppLocale, timeZone: string) {
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(intlLocale[locale], { timeZone, ...options }).format(date);
  const weekday = format({ weekday: "short" }).replace(".", "");
  return {
    day: format({ day: "numeric" }),
    month: format({ month: "short" }).replace(".", ""),
    year: format({ year: "numeric" }),
    weekday: locale === "pt" ? weekday.slice(0, 3) : weekday,
  };
}

const capitalize = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1);

function dayMonth(p: { day: string; month: string }, locale: AppLocale) {
  return locale === "pt" ? `${p.day} ${p.month}` : `${p.day} ${capitalize(p.month)}`;
}

/** "10 nov" / "10 Nov"; with the year when it is not that of `now` ("10 nov 2025"). */
export function formatShortDate(
  date: Date,
  locale: AppLocale,
  now: Date = new Date(),
  timeZone = DEFAULT_TIME_ZONE,
): string {
  const p = parts(date, locale, timeZone);
  const text = dayMonth(p, locale);
  return p.year === parts(now, locale, timeZone).year ? text : `${text} ${p.year}`;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/**
 * When it happened, as in the bell: "Now", "5 minutes ago", "1 hour ago", "Yesterday" and, from
 * then on, the weekday and date ("Ter, 10 nov" / "Tue, 10 Nov"). Future dates show the date.
 */
export function formatWhen(
  date: Date,
  locale: AppLocale,
  now: Date = new Date(),
  timeZone = DEFAULT_TIME_ZONE,
): string {
  const elapsed = now.getTime() - date.getTime();
  const relative = new Intl.RelativeTimeFormat(intlLocale[locale], { numeric: "auto" });
  if (elapsed >= 0 && elapsed < MINUTE) return capitalize(relative.format(0, "second"));
  if (elapsed >= 0 && elapsed < HOUR) {
    return capitalize(relative.format(-Math.floor(elapsed / MINUTE), "minute"));
  }
  const today = parts(now, locale, timeZone);
  const sameDay = (d: Date) => {
    const p = parts(d, locale, timeZone);
    return p.day === today.day && p.month === today.month && p.year === today.year;
  };
  if (elapsed >= 0 && sameDay(date)) {
    return capitalize(relative.format(-Math.floor(elapsed / HOUR), "hour"));
  }
  if (elapsed >= 0 && sameDay(new Date(date.getTime() + 24 * HOUR))) {
    return capitalize(relative.format(-1, "day"));
  }
  const p = parts(date, locale, timeZone);
  return `${capitalize(p.weekday)}, ${formatShortDate(date, locale, now, timeZone)}`;
}

/** Date with the year: "3 dez 2026" / "3 Dec 2026". */
export function formatLongDate(date: IsoDate, locale: AppLocale): string {
  const p = parts(new Date(`${date}T12:00:00Z`), locale, "UTC");
  return `${dayMonth(p, locale)} ${p.year}`;
}

/**
 * Last activity: "Today, 10:42", "Yesterday, 18:05" and, before that, the date with the year ("27
 * Nov 2026"). Today and yesterday come from Intl, in the session's language.
 */
export function formatLastSeen(date: Date, locale: AppLocale, now: Date = new Date()): string {
  const day = (d: Date) =>
    d.toLocaleDateString("en-CA", { timeZone: DEFAULT_TIME_ZONE }) as IsoDate;
  const days = Math.round(
    (Date.parse(`${day(now)}T00:00:00Z`) - Date.parse(`${day(date)}T00:00:00Z`)) / (24 * HOUR),
  );
  if (days === 0 || days === 1) {
    const word = new Intl.RelativeTimeFormat(intlLocale[locale], { numeric: "auto" }).format(
      -days,
      "day",
    );
    const time = new Intl.DateTimeFormat(intlLocale[locale], {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZone: DEFAULT_TIME_ZONE,
    }).format(date);
    return `${word.charAt(0).toLocaleUpperCase()}${word.slice(1)}, ${time}`;
  }
  return formatLongDate(day(date), locale);
}

/** Duration in minutes: "45 min", "1 h 20 min", "12 h", "0 h". */
export function formatDuration(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return m === 0 ? "0 h" : `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** Meeting day: "seg, 9 nov 2026" / "Mon, 9 Nov 2026". */
export function formatMeetingDay(date: Date, locale: AppLocale, timeZone = DEFAULT_TIME_ZONE) {
  const p = parts(date, locale, timeZone);
  return `${p.weekday}, ${dayMonth(p, locale)} ${p.year}`;
}

/** 24-hour time: "14:00". */
export function formatTime(date: Date, locale: AppLocale, timeZone = DEFAULT_TIME_ZONE) {
  return new Intl.DateTimeFormat(intlLocale[locale], {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone,
  }).format(date);
}

/** Task due date: "sex, 20 nov" / "Fri, 20 Nov" (with the year if it is not the current one). */
export function formatDueDay(date: IsoDate, locale: AppLocale, today: IsoDate) {
  const p = parts(new Date(`${date}T12:00:00Z`), locale, "UTC");
  const text = `${p.weekday}, ${dayMonth(p, locale)}`;
  return date.slice(0, 4) === today.slice(0, 4) ? text : `${text} ${p.year}`;
}

/** How to show a due date: overdue (red), today and tomorrow (amber) or later. */
export function dueState(date: IsoDate, today: IsoDate) {
  const days = Math.round((Date.parse(date) - Date.parse(today)) / (24 * HOUR));
  if (days < 0) return "overdue" as const;
  if (days === 0) return "today" as const;
  if (days === 1) return "tomorrow" as const;
  return "later" as const;
}

/**
 * When a version or note was made: "today, 18:05", "yesterday, 09:12" and, before that, "Tue, 10
 * Nov, 09:12" (with the year if it is not that of `now`).
 */
export function formatStamp(
  date: Date,
  locale: AppLocale,
  now: Date = new Date(),
  timeZone = DEFAULT_TIME_ZONE,
) {
  const day = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone }).format(d);
  const days = Math.round((Date.parse(day(now)) - Date.parse(day(date))) / (24 * HOUR));
  const time = formatTime(date, locale, timeZone);
  if (days === 0 || days === 1) {
    const word = new Intl.RelativeTimeFormat(intlLocale[locale], { numeric: "auto" }).format(
      -days,
      "day",
    );
    return `${word}, ${time}`;
  }
  const p = parts(date, locale, timeZone);
  return `${p.weekday}, ${formatShortDate(date, locale, now, timeZone)}, ${time}`;
}
