import { zonedInstant } from "@/lib/dates/zone";
import type { RecallCalendarPlatform } from "./types";

// Fictitious events of the simulated calendars (tests, development without accounts and the demo):
// a typical working week, this week and the next, in Lisbon time. The same event in different
// people's calendars has the same link and time (as in real life), so deduplication works.

type Template = {
  slug: string;
  title: string;
  /** 1 = Monday … 5 = Friday. */
  weekdays: number[];
  start: string;
  end: string;
  /** null: event without a meeting link (the assistant cannot join). */
  link: "teams" | "meet" | "zoom" | null;
};

const PERSONAL: Template[] = [
  {
    slug: "daily-aurora",
    title: "Daily — Projeto Aurora",
    weekdays: [1, 2, 3, 4, 5],
    start: "09:00",
    end: "09:15",
    link: "teams",
  },
  {
    slug: "ponto-situacao",
    title: "Ponto de situação semanal",
    weekdays: [2],
    start: "10:00",
    end: "11:00",
    link: "meet",
  },
  {
    slug: "revisao-norte",
    title: "Revisão de proposta — cliente Norte",
    weekdays: [1],
    start: "14:00",
    end: "15:00",
    link: "teams",
  },
  {
    slug: "planeamento",
    title: "Planeamento do trimestre",
    weekdays: [3],
    start: "11:30",
    end: "12:30",
    link: "zoom",
  },
  {
    slug: "almoco",
    title: "Almoço de equipa",
    weekdays: [3],
    start: "13:00",
    end: "14:00",
    link: null,
  },
  {
    slug: "direcao",
    title: "Alinhamento com direção",
    weekdays: [4],
    start: "17:00",
    end: "17:45",
    link: "teams",
  },
  {
    slug: "cliente-sul",
    title: "Apresentação ao cliente Sul",
    weekdays: [5],
    start: "10:30",
    end: "11:30",
    link: "teams",
  },
  {
    slug: "retrospetiva",
    title: "Retrospetiva da equipa",
    weekdays: [5],
    start: "15:00",
    end: "16:00",
    link: "meet",
  },
];

/** What reaches the assistant account by invitation. */
const INVITES: Template[] = [
  {
    slug: "fornecedor",
    title: "Chamada com fornecedor",
    weekdays: [4],
    start: "16:00",
    end: "16:45",
    link: "teams",
  },
];

const LINKS = {
  teams: (id: string) =>
    `https://teams.microsoft.com/l/meetup-join/19%3ameeting_${id}%40thread.v2/0`,
  meet: (id: string) => `https://meet.google.com/${id}`,
  zoom: (id: string) => `https://us02web.zoom.us/j/${id}`,
};

/** Monday of the week of `now` (YYYY-MM-DD), in Lisbon. */
function mondayOf(now: Date, timeZone: string) {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone }).format(now);
  const date = new Date(`${today}T12:00:00Z`);
  const weekday = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() - (weekday - 1));
  return date;
}

export type SimulatedEventSeed = {
  key: string;
  title: string;
  start: Date;
  end: Date;
  meetingUrl: string | null;
};

/** The events of a simulated calendar this week and the next. */
export function simulatedEventSeeds(
  kind: "personal" | "invites",
  now: Date,
  timeZone = "Europe/Lisbon",
): SimulatedEventSeed[] {
  const monday = mondayOf(now, timeZone);
  const seeds: SimulatedEventSeed[] = [];
  for (let week = 0; week < 2; week++) {
    for (const template of kind === "personal" ? PERSONAL : INVITES) {
      for (const weekday of template.weekdays) {
        const date = new Date(monday);
        date.setUTCDate(monday.getUTCDate() + week * 7 + weekday - 1);
        const day = date.toISOString().slice(0, 10);
        const id = `sim-${template.slug}-${day}`;
        seeds.push({
          key: id,
          title: template.title,
          start: zonedInstant(day, template.start, timeZone),
          end: zonedInstant(day, template.end, timeZone),
          meetingUrl: template.link ? LINKS[template.link](id.replace(/[^a-z0-9-]/g, "")) : null,
        });
      }
    }
  }
  return seeds;
}

/** The provider's "raw", as Recall.ai returns it (only what the app reads). */
export function simulatedRaw(
  platform: RecallCalendarPlatform,
  title: string,
  organizer: string,
  attendees: string[],
) {
  return platform === "microsoft_outlook"
    ? {
        subject: title,
        organizer: { emailAddress: { address: organizer } },
        attendees: attendees.map((address) => ({ emailAddress: { address } })),
      }
    : {
        summary: title,
        organizer: { email: organizer },
        attendees: attendees.map((email) => ({ email })),
      };
}
