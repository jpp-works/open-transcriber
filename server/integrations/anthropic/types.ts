// What the app asks of Claude: the general summary of a meeting, from the transcript and only with
// the company's instructions. Two versions with the same contract: the real one (http.ts) and the
// simulated one (simulated.ts), for the tests, for developing without a key and for the demo.

/** A transcript utterance, as sent to Claude. */
export type SummarySegment = {
  /** Utterance number (position in the meeting): Claude uses it to point to each decision. */
  position: number;
  speaker: string;
  startMs: number;
  text: string;
};

/** Colleague on the platform the summary can assign tasks to. */
export type SummaryColleague = {
  /** Short key (C1, C2…) that Claude returns as the owner. */
  key: string;
  name: string;
  jobTitle: string;
};

export type SummaryInput = {
  /** Language the summary is written in ("pt", "en" or another BCP-47 code). */
  language: string;
  /** Company instructions (Admin › Assistant and integrations). */
  companyInstructions: string | null;
  /** What the summary includes (Admin): decisions, tasks and open points. */
  include: { decisions: boolean; tasks: boolean; openPoints: boolean };
  meeting: {
    title: string;
    /** The title is provisional: Claude proposes one. */
    titleIsDefault: boolean;
    /** Meeting day in the company's time zone (YYYY-MM-DD) and weekday, for the due dates. */
    date: string;
    weekday: string;
    timeZone: string;
    project: { code: string; name: string; client: string | null } | null;
  };
  colleagues: SummaryColleague[];
  /**
   * Brief of the meeting's project, if any: only to spell names right and understand the subject.
   * "For me" does not use it.
   */
  projectBrief?: string | null;
  /** Names of those in the meeting ("Name Surname"), for the tasks' "Mentioned". */
  participants?: string[];
  segments: SummarySegment[];
};

export type SummaryOutput = {
  /** Proposed title (only when the current one is provisional). */
  title: string | null;
  paragraphs: string[];
  /**
   * Each decision with the number of the utterance where it was made (null if there is no clear
   * one).
   */
  decisions: { text: string; segment: number | null }[];
  /**
   * Agreed tasks: owner by the colleague's key (null if none) and, when whoever does it is not a
   * colleague, that person's name ("Mentioned").
   */
  tasks: {
    text: string;
    owner: string | null;
    dueDate: string | null;
    notes: string | null;
    mentioned?: string | null;
  }[];
};

export type SummaryResult = { output: SummaryOutput; model: string };

/** Claude gave no usable summary (refusal, truncated or malformed answer). */
export class SummaryError extends Error {
  constructor(
    public readonly reason: "refusal" | "truncated" | "invalid",
    message: string,
  ) {
    super(message);
    this.name = "SummaryError";
  }
}

/** "For me": what was said about the person and their work. */
export type PersonalInput = {
  /** The person's language in the app (not the meeting's). */
  language: string;
  person: { name: string; email: string; jobTitle: string };
  /** "My summary instructions" (empty: searches only by name and job title). */
  instructions: string | null;
  meeting: { title: string; date: string; weekday: string };
  segments: SummarySegment[];
};

export type PersonalOutput = {
  paragraph: string;
  /** "Your action items". */
  yours: string[];
  /** "Where you are mentioned": the utterance and the short quote. */
  mentions: { segment: number; quote: string }[];
  /** "Relevant to your work". */
  relevant: string[];
};

export type PersonalResult = { output: PersonalOutput; model: string };

/**
 * Project brief: from the project's documents, what the project is, who is who, the equipment, and
 * the terms and acronyms. Only used so the summary spells names right and understands the subject.
 */
export type BriefInput = {
  /** Language the brief is written in (the company's). */
  language: string;
  project: { code: string; name: string; client: string | null };
  documents: { name: string; text: string }[];
};

export type BriefResult = { text: string; model: string };

export interface SummaryClient {
  summarize(input: SummaryInput): Promise<SummaryResult>;
  personal(input: PersonalInput): Promise<PersonalResult>;
}

export interface BriefClient {
  brief(input: BriefInput): Promise<BriefResult>;
}
