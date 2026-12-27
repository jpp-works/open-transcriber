// What the app uses from Recall.ai (EU region). Two versions with the same contract: the real one
// (http.ts) and the simulated one (simulated.ts), for the tests, for developing without a key and
// for the demo. Documentation: https://docs.recall.ai.

export type CreateBotInput = {
  meetingUrl: string;
  /** Name shown in the meeting (up to 100 characters). */
  botName: string;
  /** Chat message on joining (up to 500 characters in Google Meet). */
  joinMessage: string;
  /** Maximum time in the waiting room, in seconds (minimum 30). */
  waitingRoomTimeoutSeconds: number;
  /** Returned in each webhook (bot.metadata). */
  metadata: { meetingId: string; companyId: string };
};

/** Assistant scheduled on a calendar event: joins at the event's time. */
export type ScheduledBotInput = Omit<CreateBotInput, "meetingUrl" | "metadata"> & {
  /** Recall.ai key that joins the same event in several calendars into a single assistant. */
  deduplicationKey: string;
  /** When it joins (join_at). */
  joinAt: string;
  metadata: { companyId: string };
};

/** A transcript file (Recall.ai's download_url): one element per utterance. */
export type RecallTranscript = {
  participant: { id: number; name: string | null; is_host?: boolean; email?: string | null };
  /** Language of the utterance (BCP-47, e.g. "pt", "en-US"), when the provider gives it. */
  language_code?: string | null;
  words: {
    text: string;
    start_timestamp: { relative: number };
    end_timestamp: { relative: number } | null;
  }[];
}[];

export type RecallParticipant = {
  id: number;
  name: string | null;
  is_host?: boolean;
  email?: string | null;
};

/** What matters about the bot after it leaves: the recording and the participants files. */
export type RecallBotRecording = {
  recordingId: string | null;
  startedAt: string | null;
  completedAt: string | null;
};

/**
 * Recall.ai error with the HTTP status (507: no free assistants, try again) and the response code,
 * when there is one (e.g. "cannot_command_unstarted_bot").
 */
export class RecallError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code: string | null = null,
  ) {
    super(message);
    this.name = "RecallError";
  }
}

/** A bot status change, as Recall.ai keeps it (status_changes). */
export type RecallStatusChange = { code: string; subCode: string | null; createdAt: string };

export interface RecallClient {
  /** Creates an assistant that joins the meeting now. Returns the bot id. */
  createBot(input: CreateBotInput): Promise<{ botId: string }>;
  /** Takes the assistant out of the meeting (irreversible). */
  leaveCall(botId: string): Promise<void>;
  /** Cancels an assistant that has not started yet (Recall.ai rejects leave_call in that case). */
  deleteBot(botId: string): Promise<void>;
  /** The bot's status changes, oldest to newest. */
  getStatusChanges(botId: string): Promise<RecallStatusChange[]>;
  /** Transcript status: processing, done, failed or deleted. */
  getTranscriptStatus(transcriptId: string): Promise<string>;
  /** The bot's recording (after bot.done). */
  getRecording(botId: string): Promise<RecallBotRecording>;
  /** Requests the transcript at the end of the meeting, with automatic language detection. */
  createTranscript(recordingId: string): Promise<{ transcriptId: string }>;
  /** The transcript file (after transcript.done). */
  downloadTranscript(transcriptId: string): Promise<RecallTranscript>;
  /** The recording's participants (name, email when Recall.ai knows it, host). */
  downloadParticipants(botId: string): Promise<RecallParticipant[]>;
  /** Deletes the recording stored in Recall.ai (irreversible). */
  deleteMedia(botId: string): Promise<void>;
}

// ─── Calendars (Calendar V2, docs.recall.ai) ─────────────────────────────────────────────

export type RecallCalendarPlatform = "google_calendar" | "microsoft_outlook";

export type RecallCalendar = {
  id: string;
  /** Email da conta ligada (platform_email). */
  email: string | null;
  status: "connecting" | "connected" | "disconnected";
};

export type RecallCalendarEvent = {
  id: string;
  calendarId: string;
  startTime: string;
  endTime: string;
  meetingUrl: string | null;
  isDeleted: boolean;
  updatedAt: string;
  /** Provider data (title, organiser, guests): see server/calendars/events.ts. */
  raw: unknown;
  /** Assistants scheduled for this event. */
  bots: { botId: string; deduplicationKey: string }[];
};

export interface RecallCalendarClient {
  /** Connects a calendar with the refresh token from the provider's OAuth. */
  createCalendar(input: {
    platform: RecallCalendarPlatform;
    refreshToken: string;
    clientId: string;
    clientSecret: string;
    metadata: Record<string, string>;
  }): Promise<RecallCalendar>;
  getCalendar(calendarId: string): Promise<RecallCalendar>;
  /** Disconnects the calendar (Recall.ai cancels the assistants scheduled from it). */
  deleteCalendar(calendarId: string): Promise<void>;
  /** Calendar events (every page), optionally only those changed since a date. */
  listEvents(calendarId: string, updatedSince?: string): Promise<RecallCalendarEvent[]>;
  /** Schedules (or reschedules) the assistant for an event. */
  scheduleBot(eventId: string, input: ScheduledBotInput): Promise<RecallCalendarEvent>;
  /** Removes the assistant from an event. */
  unscheduleBot(eventId: string): Promise<RecallCalendarEvent>;
}

/** A Recall.ai webhook, already verified (status and file events). */
export type RecallWebhook = {
  event: string;
  data: {
    /** Calendars: calendar.update and calendar.sync_events. */
    calendar_id?: string;
    last_updated_ts?: string;
    data?: { code?: string; sub_code?: string | null; updated_at?: string };
    bot?: { id: string; metadata?: Record<string, string> };
    recording?: { id: string };
    transcript?: { id: string };
  };
};
