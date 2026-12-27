import "server-only";
import { Prisma, type MeetingPlatform, type MeetingStatus } from "@/generated/prisma/client";
import { displayName } from "@/lib/format/names";
import type { MemberCtx } from "@/server/auth/context";
import { visibleMeetings } from "./meetings";
import type { ScopedDb } from "./scoped";

// History: the meetings the person can see, by day, with filters (project, period, whose) and exact
// word search in transcripts, summaries and titles, ignoring accents and case. Anyone who received
// the meeting as shared only finds what was included for them.

export type HistoryFilters = {
  /** Project id, "none" (no project) or null (all). */
  project: string | null;
  /** Days back, or null (since ever). */
  days: number | null;
  whose: "all" | "mine" | "shared";
};

export type HistoryMeeting = {
  id: string;
  title: string;
  /** Start (or creation, if it never started). */
  at: string;
  recordedMinutes: number;
  status: MeetingStatus;
  failureCode: string | null;
  platform: MeetingPlatform;
  participants: number;
  project: { code: string; name: string } | null;
  /** Who shared it with the person (if they only have it through sharing). */
  sharedBy: string | null;
  /** Open and total tasks (null: the person cannot see the tasks). */
  tasks: { open: number; total: number } | null;
};

export type HistoryHit = {
  source: "title" | "summary" | "transcript";
  text: string;
  speaker: string | null;
  startMs: number | null;
};

/** Statuses that enter History: those that recorded or tried to (not the scheduled ones). */
const SHOWN: MeetingStatus[] = ["RECORDING", "PROCESSING", "READY", "FAILED"];

/** The History meetings with the filters (no search). */
async function filteredMeetings(db: ScopedDb, ctx: MemberCtx, filters: HistoryFilters, now: Date) {
  const since = filters.days ? new Date(now.getTime() - filters.days * 86_400_000) : null;
  const whose: Prisma.MeetingWhereInput =
    filters.whose === "mine"
      ? {
          OR: [{ sentById: ctx.memberId }, { participants: { some: { memberId: ctx.memberId } } }],
        }
      : filters.whose === "shared"
        ? { shares: { some: { memberId: ctx.memberId } } }
        : {};
  return db.meeting.findMany({
    where: {
      AND: [
        visibleMeetings(ctx),
        whose,
        { status: { in: SHOWN } },
        // Removed from the waiting room on purpose: not kept in History.
        { OR: [{ failureCode: null }, { failureCode: { not: "removed" } }] },
        filters.project === "none"
          ? { projectId: null }
          : filters.project
            ? { projectId: filters.project }
            : {},
        since
          ? { OR: [{ startAt: { gte: since } }, { startAt: null, createdAt: { gte: since } }] }
          : {},
      ],
    },
    include: {
      project: { select: { code: true, name: true } },
      _count: { select: { participants: true } },
      tasks: { select: { status: true } },
      shares: {
        where: { memberId: ctx.memberId },
        include: { sharedBy: { select: { user: { select: { name: true } } } } },
      },
      participants: { where: { memberId: ctx.memberId }, select: { id: true } },
    },
    orderBy: [{ startAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
    take: 500,
  });
}

type Loaded = Awaited<ReturnType<typeof filteredMeetings>>[number];

/** What the person sees of each meeting (as in meetingAccess, without one query per meeting). */
function partsOf(ctx: MemberCtx, m: Loaded) {
  const present = m.sentById === ctx.memberId || m.participants.length > 0;
  const owns =
    ctx.role === "ADMIN" ||
    present ||
    (ctx.role === "PM" && !!m.projectId && ctx.managedProjectIds.has(m.projectId));
  const share = m.shares[0];
  if (owns || !share) return { summary: true, tasks: true, transcript: true, sharedBy: null };
  return {
    summary: share.includeSummary,
    tasks: share.includeTasks,
    transcript: share.includeTranscript,
    sharedBy: share.sharedBy.user.name,
  };
}

function view(ctx: MemberCtx, m: Loaded): HistoryMeeting {
  const parts = partsOf(ctx, m);
  const open = m.tasks.filter((t) => t.status !== "DONE").length;
  return {
    id: m.id,
    title: m.title,
    at: (m.startAt ?? m.createdAt).toISOString(),
    recordedMinutes: Math.round(m.recordedSeconds / 60),
    status: m.status,
    failureCode: m.failureCode,
    platform: m.platform,
    participants: m._count.participants,
    project: m.project,
    sharedBy: parts.sharedBy,
    tasks: parts.tasks && m.tasks.length > 0 ? { open, total: m.tasks.length } : null,
  };
}

export async function loadHistory(
  db: ScopedDb,
  ctx: MemberCtx,
  filters: HistoryFilters,
  now: Date = new Date(),
): Promise<HistoryMeeting[]> {
  return (await filteredMeetings(db, ctx, filters, now)).map((m) => view(ctx, m));
}

/** Search words, without extra spaces (the exact sequence is what is searched). */
export function normalizeQuery(q: string) {
  return q.trim().replace(/\s+/g, " ").slice(0, 100);
}

/** Without accents and in lower case (like unaccent(lower()) on the Postgres side). */
const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

/**
 * Postgres regular expression for the whole word (or words), already without accents and in lower
 * case. (Do not pass the expression through lower(): the \M end-of-word would become \m.)
 */
function wordRegex(q: string) {
  const escaped = fold(q).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return `\\m${escaped}\\M`;
}

const EXCERPT = 90;

/** The excerpt around the word, with "…" where it is cut. */
export function excerpt(text: string, q: string) {
  const at = fold(text).indexOf(fold(q));
  if (at < 0 || text.length <= EXCERPT * 2) return text;
  const start = Math.max(0, at - EXCERPT);
  const end = Math.min(text.length, at + q.length + EXCERPT);
  return `${start > 0 ? "…" : ""}${text.slice(start, end).trim()}${end < text.length ? "…" : ""}`;
}

export type HistorySearchResult = HistoryMeeting & { hits: HistoryHit[] };

/**
 * Search in the meetings that pass the filters: titles, current summary (paragraphs and decisions)
 * and transcript, according to what the person can see of each one.
 */
export async function searchHistory(
  db: ScopedDb,
  ctx: MemberCtx,
  filters: HistoryFilters,
  query: string,
  now: Date = new Date(),
): Promise<HistorySearchResult[]> {
  const q = normalizeQuery(query);
  if (!q) return [];
  const meetings = await filteredMeetings(db, ctx, filters, now);
  if (meetings.length === 0) return [];
  const ids = meetings.map((m) => m.id);
  const pattern = wordRegex(q);

  const [segments, summaries] = await Promise.all([
    db.$queryRaw<{ meetingId: string; speaker: string; startMs: number; text: string }[]>`
      select "meetingId", speaker, "startMs", text from "TranscriptSegment"
      where "companyId" = ${ctx.companyId} and "meetingId" in (${Prisma.join(ids)})
        and unaccent(lower(text)) ~ ${pattern}
      order by "meetingId", "startMs", position
      limit 2000`,
    db.$queryRaw<{ meetingId: string; text: string }[]>`
      with current as (
        select distinct on ("meetingId") "meetingId", paragraphs, decisions
        from "SummaryVersion"
        where "companyId" = ${ctx.companyId} and "meetingId" in (${Prisma.join(ids)})
        order by "meetingId", number desc
      )
      select "meetingId", t.text from current,
        lateral (
          select jsonb_array_elements_text(current.paragraphs) as text
          union all
          select d->>'text' from jsonb_array_elements(current.decisions) d
        ) t
      where unaccent(lower(t.text)) ~ ${pattern}
      limit 2000`,
  ]);

  const titleRe = new RegExp(
    `(^|[^\\p{L}\\p{N}])${fold(q).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\p{L}\\p{N}])`,
    "u",
  );

  const results: HistorySearchResult[] = [];
  for (const m of meetings) {
    const parts = partsOf(ctx, m);
    const hits: HistoryHit[] = [];
    if (titleRe.test(fold(m.title))) {
      hits.push({ source: "title", text: m.title, speaker: null, startMs: null });
    }
    if (parts.summary) {
      for (const s of summaries.filter((s) => s.meetingId === m.id)) {
        hits.push({ source: "summary", text: excerpt(s.text, q), speaker: null, startMs: null });
      }
    }
    if (parts.transcript) {
      for (const s of segments.filter((s) => s.meetingId === m.id)) {
        hits.push({
          source: "transcript",
          text: excerpt(s.text, q),
          speaker: displayName(s.speaker),
          startMs: s.startMs,
        });
      }
    }
    if (hits.length) results.push({ ...view(ctx, m), hits });
  }
  return results;
}
