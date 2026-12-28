import type { SimulatedRecallClient } from "@/server/integrations/recall/simulated";
import type { RecallCalendarEvent, ScheduledBotInput } from "@/server/integrations/recall/types";

// The calendars of the simulated Recall.ai, and the assistants already scheduled for their events,
// exist only in its memory. demo/snapshot.ts connects them while preparing the database and saves
// them; the page puts them back, so the events in the database keep working (the assistant joins at
// the right time, or is removed).

type Calendar = { id: string; events: Map<string, RecallCalendarEvent> };
type Bot = { id: string; changes: unknown[]; timers: unknown[] };
type Memory = {
  calendars: Map<string, Calendar>;
  bots: Map<string, Bot>;
  dedup: Map<string, string>;
  later(bot: Bot, ms: number, run: () => Promise<void>): void;
};

const memoryOf = (recall: SimulatedRecallClient) => recall as unknown as Memory;

/** Takes note of the time each assistant joins: afterwards only its timer would know. */
export function noteJoinTimes(recall: SimulatedRecallClient) {
  const joinAt: Record<string, string> = {};
  const schedule = recall.scheduleBot.bind(recall);
  recall.scheduleBot = async (eventId: string, input: ScheduledBotInput) => {
    const event = await schedule(eventId, input);
    for (const { botId } of event.bots) joinAt[botId] ??= input.joinAt;
    return event;
  };
  return joinAt;
}

export function saveCalendars(recall: SimulatedRecallClient, joinAt: Record<string, string>) {
  const { calendars, bots, dedup } = memoryOf(recall);
  return {
    calendars: [...calendars.values()].map((c) => ({ ...c, events: [...c.events.values()] })),
    dedup: [...dedup],
    bots: [...bots.values()].map(({ timers, ...bot }) => {
      if (timers.length > 0 || bot.changes.length > 0 || !joinAt[bot.id]) {
        throw new Error("A sample assistant has already started: it would be lost in the demo.");
      }
      return { ...bot, joinAt: joinAt[bot.id]! };
    }),
  };
}

export function restoreCalendars(
  recall: SimulatedRecallClient,
  saved: ReturnType<typeof saveCalendars>,
) {
  const memory = memoryOf(recall);
  for (const { events, ...calendar } of saved.calendars) {
    memory.calendars.set(calendar.id, {
      ...calendar,
      events: new Map(events.map((event) => [event.id, event])),
    });
  }
  for (const [key, botId] of saved.dedup) memory.dedup.set(key, botId);
  for (const { joinAt, ...rest } of saved.bots) {
    const bot: Bot = { ...rest, timers: [] };
    memory.bots.set(bot.id, bot);
    memory.later(bot, Math.max(0, Date.parse(joinAt) - Date.now()), () => recall.advance(bot.id));
  }
}
