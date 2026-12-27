import { randomUUID } from "node:crypto";
import { simulatedEventSeeds, simulatedRaw } from "./simulated-events";
import {
  RecallError,
  type CreateBotInput,
  type RecallCalendar,
  type RecallCalendarClient,
  type RecallCalendarEvent,
  type RecallCalendarPlatform,
  type RecallClient,
  type ScheduledBotInput,
  type RecallParticipant,
  type RecallStatusChange,
  type RecallTranscript,
  type RecallWebhook,
} from "./types";

// Simulated Recall.ai: the same contract as the real one, without network. Each assistant goes
// through its statuses by itself and "sends" the webhooks to the app (deliver), as Recall.ai would.
// Used by the tests, for developing without a key and for the demo. What happens is chosen in the
// link, with ?simular=… (only here; the real Recall.ai ignores it): nothing or "gravar" (record):
// waiting room → recording → leaves by itself after `recordMs`; "sala-de-espera" (waiting room):
// stays there until removed or past the limit; "link-invalido" (invalid link): fails right away
// (meeting_not_found). Also simulates the calendars (Calendar V2): each connected calendar brings
// fictitious events for this week and the next (simulated-events.ts) and notifies the app
// (calendar.sync_events); assistants scheduled on an event only start at the joining time
// (join_at).

export type SimulatedOptions = {
  /** Delivers a webhook to the app (the same handling as the real endpoint). */
  deliver: (webhook: RecallWebhook) => Promise<void>;
  /** Interval between statuses, in ms. */
  stepMs?: number;
  /** How long it records before leaving by itself, in ms. */
  recordMs?: number;
  /** false: statuses only advance when a test asks for it (advance). */
  autoplay?: boolean;
  /** Clock for the events (the tests use a fixed one). */
  now?: () => Date;
};

type Scenario = "record" | "waitingRoom" | "invalidLink";

type SimCalendar = {
  id: string;
  platform: RecallCalendarPlatform;
  email: string;
  status: RecallCalendar["status"];
  events: Map<string, RecallCalendarEvent>;
};

type SimBot = {
  id: string;
  /** What Recall.ai would keep in status_changes (also when the webhook is lost). */
  changes: RecallStatusChange[];
  input: CreateBotInput;
  scenario: Scenario;
  recorded: boolean;
  ended: boolean;
  recordingId: string;
  timers: ReturnType<typeof setTimeout>[];
};

function scenarioOf(url: string): Scenario {
  const value = new URL(url).searchParams.get("simular");
  if (value === "sala-de-espera") return "waitingRoom";
  if (value === "link-invalido") return "invalidLink";
  return "record";
}

export class SimulatedRecallClient implements RecallClient, RecallCalendarClient {
  private readonly bots = new Map<string, SimBot>();
  private readonly calendars = new Map<string, SimCalendar>();
  /** deduplication_key → assistant (a single one for the same event in several calendars). */
  private readonly dedup = new Map<string, string>();
  private readonly transcripts = new Map<string, string>();
  private readonly stepMs: number;
  private readonly recordMs: number;
  private readonly autoplay: boolean;

  constructor(private readonly options: SimulatedOptions) {
    this.stepMs = options.stepMs ?? 1500;
    this.recordMs = options.recordMs ?? 60_000;
    this.autoplay = options.autoplay ?? true;
  }

  private emit(bot: SimBot, event: string, extra: Partial<RecallWebhook["data"]> = {}) {
    const [code, subCode] = event.split(":") as [string, string | undefined];
    if (code.startsWith("bot.")) {
      bot.changes.push({
        code: code.slice("bot.".length),
        subCode: subCode ?? null,
        createdAt: (this.options.now?.() ?? new Date()).toISOString(),
      });
    }
    return this.options.deliver({
      event: code,
      data: {
        data: {
          code: code.replace(/^bot\.|^transcript\./, ""),
          sub_code: subCode ?? null,
          updated_at: (this.options.now?.() ?? new Date()).toISOString(),
        },
        bot: {
          id: bot.id,
          metadata: {
            meeting_id: bot.input.metadata.meetingId,
            company_id: bot.input.metadata.companyId,
          },
        },
        ...extra,
      },
    });
  }

  private later(bot: SimBot, ms: number, run: () => Promise<void>) {
    if (!this.autoplay) return;
    const timer = setTimeout(() => {
      run().catch((error) => console.error("[simulated recall]", error));
    }, ms);
    timer.unref?.();
    bot.timers.push(timer);
  }

  async createBot(input: CreateBotInput) {
    return { botId: this.spawn(input, this.stepMs).id };
  }

  /** A new assistant, which starts joining in `delayMs`. */
  private spawn(input: CreateBotInput, delayMs: number) {
    const bot: SimBot = {
      id: `sim-bot-${randomUUID()}`,
      changes: [],
      input,
      scenario: scenarioOf(input.meetingUrl),
      recorded: false,
      ended: false,
      recordingId: `sim-rec-${randomUUID()}`,
      timers: [],
    };
    this.bots.set(bot.id, bot);
    this.later(bot, Math.max(this.stepMs, delayMs), () => this.advance(bot.id));
    return bot;
  }

  /** The assistant's next status (by itself with autoplay; by hand in the tests). */
  async advance(botId: string) {
    const bot = this.bot(botId);
    if (bot.ended) return;
    if (bot.scenario === "invalidLink") {
      bot.ended = true;
      await this.emit(bot, "bot.joining_call");
      await this.emit(bot, "bot.fatal:meeting_not_found");
      await this.emit(bot, "bot.done");
      return;
    }
    await this.emit(bot, "bot.joining_call");
    await this.emit(bot, "bot.in_waiting_room");
    if (bot.scenario === "waitingRoom") {
      // Stays until removed or past the waiting room limit.
      this.later(bot, bot.input.waitingRoomTimeoutSeconds * 1000, () =>
        this.end(bot, "timeout_exceeded_waiting_room"),
      );
      return;
    }
    this.later(bot, this.stepMs, async () => {
      bot.recorded = true;
      await this.emit(bot, "bot.in_call_recording");
      this.later(bot, this.recordMs, () => this.end(bot, "timeout_exceeded_everyone_left"));
    });
  }

  /** Starts recording now (tests). */
  async startRecording(botId: string) {
    const bot = this.bot(botId);
    bot.recorded = true;
    await this.emit(bot, "bot.in_call_recording");
  }

  private async end(bot: SimBot, subCode: string) {
    if (bot.ended) return;
    bot.ended = true;
    bot.timers.forEach(clearTimeout);
    await this.emit(bot, `bot.call_ended:${subCode}`);
    await this.emit(bot, "bot.done");
  }

  async leaveCall(botId: string) {
    const bot = this.bot(botId);
    // Like Recall.ai: a bot that has not started joining does not accept leave_call.
    if (bot.changes.length === 0) {
      throw new RecallError(
        400,
        "Cannot send a command to a bot which has not been started.",
        "cannot_command_unstarted_bot",
      );
    }
    // Like Recall.ai: the answer arrives now; the webhooks come later.
    if (this.autoplay) {
      this.later(bot, 50, () => this.end(bot, "bot_received_leave_call"));
    } else {
      await this.end(bot, "bot_received_leave_call");
    }
  }

  async deleteBot(botId: string) {
    const bot = this.bot(botId);
    bot.ended = true;
    bot.timers.forEach(clearTimeout);
  }

  async getStatusChanges(botId: string) {
    return [...this.bot(botId).changes];
  }

  async getTranscriptStatus(transcriptId: string) {
    if (!this.transcripts.has(transcriptId)) {
      throw new RecallError(404, `Unknown transcript ${transcriptId}.`);
    }
    return "done";
  }

  async getRecording(botId: string) {
    const bot = this.bot(botId);
    return {
      recordingId: bot.recorded ? bot.recordingId : null,
      startedAt: null,
      completedAt: null,
    };
  }

  async createTranscript(recordingId: string) {
    const bot = [...this.bots.values()].find((b) => b.recordingId === recordingId);
    if (!bot) throw new RecallError(404, `Unknown recording ${recordingId}.`);
    const transcriptId = `sim-tr-${randomUUID()}`;
    this.transcripts.set(transcriptId, bot.id);
    const done = () =>
      this.emit(bot, "transcript.done", {
        transcript: { id: transcriptId },
        recording: { id: recordingId },
      });
    if (this.autoplay) this.later(bot, this.stepMs, done);
    else queueMicrotask(() => void done().catch(() => {}));
    return { transcriptId };
  }

  async downloadTranscript(transcriptId: string) {
    if (!this.transcripts.has(transcriptId)) {
      throw new RecallError(404, `Unknown transcript ${transcriptId}.`);
    }
    return SIMULATED_TRANSCRIPT;
  }

  async downloadParticipants(botId: string) {
    this.bot(botId);
    return SIMULATED_PARTICIPANTS;
  }

  async deleteMedia(botId: string) {
    this.bot(botId);
  }

  // ─── Calendars ────────────────────────────────────────────────────────────

  private nowIso() {
    return (this.options.now?.() ?? new Date()).toISOString();
  }

  /** Tells the app that the events changed (calendar.sync_events), right after. */
  private syncLater(calendar: SimCalendar) {
    const run = () =>
      this.options
        .deliver({
          event: "calendar.sync_events",
          data: { calendar_id: calendar.id, last_updated_ts: this.nowIso() },
        })
        .catch((error) => console.error("[simulated recall]", error));
    if (this.autoplay) setTimeout(run, 50).unref?.();
    else queueMicrotask(() => void run());
  }

  async createCalendar(input: {
    platform: RecallCalendarPlatform;
    refreshToken: string;
    clientId: string;
    clientSecret: string;
    metadata: Record<string, string>;
  }) {
    const calendar: SimCalendar = {
      id: `sim-cal-${randomUUID()}`,
      platform: input.platform,
      email: input.metadata.email ?? "calendario@exemplo.test",
      status: "connected",
      events: new Map(),
    };
    const kind = input.metadata.kind === "invites" ? "invites" : "personal";
    const now = this.nowIso();
    for (const seed of simulatedEventSeeds(kind, this.options.now?.() ?? new Date())) {
      const id = `sim-ev-${randomUUID()}`;
      calendar.events.set(id, {
        id,
        calendarId: calendar.id,
        startTime: seed.start.toISOString(),
        endTime: seed.end.toISOString(),
        meetingUrl: seed.meetingUrl,
        isDeleted: false,
        updatedAt: now,
        raw: simulatedRaw(input.platform, seed.title, calendar.email, [calendar.email]),
        bots: [],
      });
    }
    this.calendars.set(calendar.id, calendar);
    this.syncLater(calendar);
    return { id: calendar.id, email: calendar.email, status: calendar.status };
  }

  async getCalendar(calendarId: string) {
    const calendar = this.calendar(calendarId);
    return { id: calendar.id, email: calendar.email, status: calendar.status };
  }

  async deleteCalendar(calendarId: string) {
    const calendar = this.calendar(calendarId);
    calendar.status = "disconnected";
    for (const event of calendar.events.values()) {
      if (event.bots.length) await this.unscheduleBot(event.id);
    }
  }

  async listEvents(calendarId: string, updatedSince?: string) {
    const events = [...this.calendar(calendarId).events.values()];
    return updatedSince ? events.filter((e) => e.updatedAt >= updatedSince) : events;
  }

  async scheduleBot(eventId: string, input: ScheduledBotInput) {
    const event = this.event(eventId);
    if (!event.meetingUrl) throw new RecallError(400, "Event without a meeting link.");
    let botId = this.dedup.get(input.deduplicationKey);
    const existing = botId ? this.bots.get(botId) : undefined;
    if (!existing || existing.ended) {
      const delay = Date.parse(input.joinAt) - (this.options.now?.() ?? new Date()).getTime();
      botId = this.spawn(
        {
          meetingUrl: event.meetingUrl,
          botName: input.botName,
          joinMessage: input.joinMessage,
          waitingRoomTimeoutSeconds: input.waitingRoomTimeoutSeconds,
          metadata: { meetingId: "", companyId: input.metadata.companyId },
        },
        delay,
      ).id;
      this.dedup.set(input.deduplicationKey, botId);
    }
    event.bots = [{ botId: botId!, deduplicationKey: input.deduplicationKey }];
    return { ...event };
  }

  async unscheduleBot(eventId: string) {
    const event = this.event(eventId);
    const removed = event.bots;
    event.bots = [];
    // Like Recall.ai: the assistant only disappears when no event uses it.
    for (const { botId, deduplicationKey } of removed) {
      const stillUsed = [...this.calendars.values()].some((c) =>
        [...c.events.values()].some((e) => e.bots.some((b) => b.botId === botId)),
      );
      if (!stillUsed) {
        this.dedup.delete(deduplicationKey);
        const bot = this.bots.get(botId);
        if (bot && bot.changes.length === 0) {
          bot.ended = true;
          bot.timers.forEach(clearTimeout);
        }
      }
    }
    return { ...event };
  }

  /** Tests: changes an event (time, title, deleted) and notifies the app. */
  async changeEvent(
    eventId: string,
    change: { start?: Date; end?: Date; isDeleted?: boolean; title?: string },
  ) {
    const event = this.event(eventId);
    const calendar = this.calendar(event.calendarId);
    if (change.start) event.startTime = change.start.toISOString();
    if (change.end) event.endTime = change.end.toISOString();
    if (change.isDeleted !== undefined) {
      event.isDeleted = change.isDeleted;
      // Like Recall.ai: a deleted event no longer has an assistant.
      if (change.isDeleted && event.bots.length) await this.unscheduleBot(eventId);
    }
    if (change.title) {
      event.raw = simulatedRaw(calendar.platform, change.title, calendar.email, [calendar.email]);
    }
    event.updatedAt = this.nowIso();
    this.syncLater(calendar);
  }

  /** Tests: a calendar's events. */
  eventsOf(calendarId: string) {
    return [...this.calendar(calendarId).events.values()];
  }

  /** Tests: the assistant starts now (without waiting for the joining time). */
  async joinNow(botId: string) {
    await this.advance(botId);
  }

  private calendar(calendarId: string) {
    const calendar = this.calendars.get(calendarId);
    if (!calendar) throw new RecallError(404, `Unknown calendar ${calendarId}.`);
    return calendar;
  }

  private event(eventId: string) {
    for (const calendar of this.calendars.values()) {
      const event = calendar.events.get(eventId);
      if (event) return event;
    }
    throw new RecallError(404, `Unknown event ${eventId}.`);
  }

  private bot(botId: string) {
    const bot = this.bots.get(botId);
    if (!bot) throw new RecallError(404, `Unknown assistant ${botId}.`);
    return bot;
  }
}

// A short fictitious meeting, in European Portuguese.
const line = (
  participant: RecallParticipant,
  from: number,
  text: string,
): RecallTranscript[number] => {
  const words = text.split(" ");
  const step = 0.4;
  return {
    participant,
    language_code: "pt",
    words: words.map((word, i) => ({
      text: word,
      start_timestamp: { relative: from + i * step },
      end_timestamp: { relative: from + (i + 1) * step },
    })),
  };
};

export const SIMULATED_PARTICIPANTS: RecallParticipant[] = [
  { id: 1, name: "Marta Silva", is_host: true, email: "marta.silva@empresa-exemplo.test" },
  { id: 2, name: "Carla Nunes", is_host: false, email: null },
];

const [marta, carla] = SIMULATED_PARTICIPANTS as [RecallParticipant, RecallParticipant];

export const SIMULATED_TRANSCRIPT: RecallTranscript = [
  line(marta, 2, "Bom dia a todos. Vamos rever a proposta para o cliente Norte."),
  line(carla, 9, "Bom dia. Do nosso lado, o prazo de entrega é o ponto mais importante."),
  line(marta, 16, "Combinado. Enviamos a proposta revista até sexta-feira."),
  line(carla, 23, "Perfeito. A formação pode ficar num orçamento separado?"),
  line(marta, 30, "Sim, fica separada. Decidimos assim e eu trato do envio."),
];
