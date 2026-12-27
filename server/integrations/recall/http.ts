import "server-only";
import {
  RecallError,
  type CreateBotInput,
  type RecallCalendar,
  type RecallCalendarClient,
  type RecallCalendarEvent,
  type RecallCalendarPlatform,
  type ScheduledBotInput,
  type RecallBotRecording,
  type RecallClient,
  type RecallParticipant,
  type RecallStatusChange,
  type RecallTranscript,
} from "./types";

// Real Recall.ai client, in the EU region (Frankfurt). The calls and fields follow the
// documentation (docs.recall.ai). Whatever has not been confirmed against the real service says so.

export const RECALL_EU_BASE_URL = "https://eu-central-1.recall.ai";

type Bot = {
  id: string;
  status_changes?: { code: string; sub_code?: string | null; created_at: string }[];
  recordings?: {
    id: string;
    started_at?: string | null;
    completed_at?: string | null;
    media_shortcuts?: {
      participant_events?: { data?: { participants_download_url?: string | null } } | null;
    } | null;
  }[];
};

type CalendarJson = {
  id: string;
  platform_email?: string | null;
  status: RecallCalendar["status"];
};
type EventJson = {
  id: string;
  calendar_id: string;
  start_time: string;
  end_time: string;
  meeting_url: string | null;
  is_deleted: boolean;
  updated_at: string;
  raw: unknown;
  bots?: { bot_id: string; deduplication_key: string }[];
};

const calendarOf = (c: CalendarJson): RecallCalendar => ({
  id: c.id,
  email: c.platform_email ?? null,
  status: c.status,
});

const eventOf = (e: EventJson): RecallCalendarEvent => ({
  id: e.id,
  calendarId: e.calendar_id,
  startTime: e.start_time,
  endTime: e.end_time,
  meetingUrl: e.meeting_url,
  isDeleted: e.is_deleted,
  updatedAt: e.updated_at,
  raw: e.raw,
  bots: (e.bots ?? []).map((b) => ({ botId: b.bot_id, deduplicationKey: b.deduplication_key })),
});

/** Assistant configuration, the same for those sent by link and the scheduled ones. */
function botConfig(input: Omit<CreateBotInput, "meetingUrl" | "metadata">) {
  return {
    bot_name: input.botName,
    chat: { on_bot_join: { send_to: "everyone", message: input.joinMessage } },
    automatic_leave: { waiting_room_timeout: input.waitingRoomTimeoutSeconds },
    recording_config: {
      // Recall.ai keeps the minimum: the app deletes the recording after storing the transcript; 7
      // days (free) as a safety net if something fails halfway.
      retention: { type: "timed", hours: 168 },
    },
  };
}

export class HttpRecallClient implements RecallClient, RecallCalendarClient {
  constructor(
    private readonly apiKey: string,
    private readonly baseUrl: string = RECALL_EU_BASE_URL,
  ) {}

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const response = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: {
        // "The Token prefix is optional" (docs.recall.ai, Authentication).
        Authorization: `Token ${this.apiKey}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) {
      const text = await response.text();
      let code: string | null = null;
      try {
        code = (JSON.parse(text) as { code?: string }).code ?? null;
      } catch {
        // Answer without JSON: no code.
      }
      // Only the error's number and code: Recall.ai's response may contain names and meeting links,
      // and the error message goes to the logs and to Sentry.
      throw new RecallError(
        response.status,
        `Recall.ai ${method} ${path}: ${response.status}${code ? ` ${code}` : ""}`,
        code,
      );
    }
    const text = await response.text();
    return (text ? JSON.parse(text) : null) as T;
  }

  async createBot(input: CreateBotInput) {
    const bot = await this.call<Bot>("POST", "/api/v1/bot/", {
      meeting_url: input.meetingUrl,
      ...botConfig(input),
      metadata: { meeting_id: input.metadata.meetingId, company_id: input.metadata.companyId },
    });
    return { botId: bot.id };
  }

  // ─── Calendars (Calendar V2) ────────────────────────────────────────────────

  async createCalendar(input: {
    platform: RecallCalendarPlatform;
    refreshToken: string;
    clientId: string;
    clientSecret: string;
    metadata: Record<string, string>;
  }) {
    return calendarOf(
      await this.call<CalendarJson>("POST", "/api/v2/calendars/", {
        platform: input.platform,
        oauth_client_id: input.clientId,
        oauth_client_secret: input.clientSecret,
        oauth_refresh_token: input.refreshToken,
        metadata: input.metadata,
      }),
    );
  }

  async getCalendar(calendarId: string) {
    return calendarOf(await this.call<CalendarJson>("GET", `/api/v2/calendars/${calendarId}/`));
  }

  async deleteCalendar(calendarId: string) {
    await this.call("DELETE", `/api/v2/calendars/${calendarId}/`);
  }

  async listEvents(calendarId: string, updatedSince?: string) {
    const events: RecallCalendarEvent[] = [];
    const query = new URLSearchParams({ calendar_id: calendarId });
    if (updatedSince) query.set("updated_at__gte", updatedSince);
    let path: string | null = `/api/v2/calendar-events/?${query}`;
    while (path) {
      const page: { next: string | null; results: EventJson[] } = await this.call("GET", path);
      events.push(...page.results.map(eventOf));
      // "next" is the URL of the next page (or just the cursor): the path is kept.
      if (!page.next) path = null;
      else if (page.next.startsWith("http")) {
        path = page.next.slice(new URL(page.next).origin.length);
      } else {
        query.set("cursor", page.next);
        path = `/api/v2/calendar-events/?${query}`;
      }
    }
    return events;
  }

  async scheduleBot(eventId: string, input: ScheduledBotInput) {
    return eventOf(
      await this.call<EventJson>("POST", `/api/v2/calendar-events/${eventId}/bot/`, {
        deduplication_key: input.deduplicationKey,
        bot_config: {
          ...botConfig(input),
          join_at: input.joinAt,
          metadata: { company_id: input.metadata.companyId },
        },
      }),
    );
  }

  async unscheduleBot(eventId: string) {
    // Not yet confirmed against the real API: the path of "Remove Bot From Calendar Event".
    return eventOf(await this.call<EventJson>("DELETE", `/api/v2/calendar-events/${eventId}/bot/`));
  }

  async leaveCall(botId: string) {
    await this.call("POST", `/api/v1/bot/${botId}/leave_call/`);
  }

  async deleteBot(botId: string) {
    await this.call("DELETE", `/api/v1/bot/${botId}/`);
  }

  async getStatusChanges(botId: string): Promise<RecallStatusChange[]> {
    return ((await this.getBot(botId)).status_changes ?? []).map((change) => ({
      code: change.code,
      subCode: change.sub_code ?? null,
      createdAt: change.created_at,
    }));
  }

  async getTranscriptStatus(transcriptId: string) {
    const transcript = await this.call<{ status?: { code?: string } }>(
      "GET",
      `/api/v1/transcript/${transcriptId}/`,
    );
    return transcript.status?.code ?? "processing";
  }

  private getBot(botId: string) {
    return this.call<Bot>("GET", `/api/v1/bot/${botId}/`);
  }

  async getRecording(botId: string): Promise<RecallBotRecording> {
    const recording = (await this.getBot(botId)).recordings?.[0];
    return {
      recordingId: recording?.id ?? null,
      startedAt: recording?.started_at ?? null,
      completedAt: recording?.completed_at ?? null,
    };
  }

  async createTranscript(recordingId: string) {
    const transcript = await this.call<{ id: string }>(
      "POST",
      `/api/v1/recording/${recordingId}/create_transcript/`,
      // Recall.ai transcription at the end of the meeting, with automatic language detection.
      { provider: { recallai_async: { language_code: "auto" } } },
    );
    return { transcriptId: transcript.id };
  }

  async downloadTranscript(transcriptId: string) {
    const transcript = await this.call<{ data?: { download_url?: string | null } }>(
      "GET",
      `/api/v1/transcript/${transcriptId}/`,
    );
    const url = transcript.data?.download_url;
    if (!url) throw new RecallError(404, `Transcript ${transcriptId} without download_url.`);
    return download<RecallTranscript>(url);
  }

  async downloadParticipants(botId: string) {
    // Not confirmed against the real service: that the list comes by default with the meeting's
    // bots.
    const url =
      (await this.getBot(botId)).recordings?.[0]?.media_shortcuts?.participant_events?.data
        ?.participants_download_url ?? null;
    return url ? download<RecallParticipant[]>(url) : [];
  }

  async deleteMedia(botId: string) {
    await this.call("POST", `/api/v1/bot/${botId}/delete_media/`);
  }
}

/** The files come from pre-signed URLs: without the Authorization header. */
async function download<T>(url: string): Promise<T> {
  const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new RecallError(response.status, `Download failed: ${response.status}`);
  return (await response.json()) as T;
}
