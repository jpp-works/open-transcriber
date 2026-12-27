import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { displayName } from "@/lib/format/names";
import { applySharingRules, type ExternalShare } from "./auto-share";
import { effectiveSettings } from "./defaults";
import { SEGMENT_ORDER } from "./segments";
import type {
  SummaryClient,
  SummaryInput,
  SummaryOutput,
} from "@/server/integrations/anthropic/types";

// General summary of a meeting with Claude: transcript stored → summary with only the company's
// instructions → version 1, decisions and tasks → Ready → "Summary ready" for the attendees →
// auto-sharing rules (auto-share.ts). Runs right after the transcript and, as a safety net,
// whenever someone opens the meeting or the Calendar panel and in the daily job: those pending for
// over a minute and those stuck halfway for over five restart. After 3 failed attempts the meeting
// becomes Ready with only the transcript, and "Regenerate" starts over.

export type SummaryDeps = {
  db: PrismaClient;
  claude: SummaryClient;
  now: () => Date;
  /** Email notice to those who got notifications. */
  warn?: (memberIds: string[]) => void;
  /** Claude for the demo copies (simulated: nothing leaves the app). */
  demoClaude?: SummaryClient;
  /** Auto-sharing by email to external people (after the transaction). */
  emailExternals?: (meetingId: string, shares: ExternalShare[]) => Promise<void>;
};

export const MAX_ATTEMPTS = 3;
/** Pending for longer than this (failed or never started): try again. */
export const RETRY_AFTER_MS = 60_000;
/** Being generated for longer than this: the process died halfway; restart. */
export const STUCK_AFTER_MS = 5 * 60_000;

/** Valid YYYY-MM-DD due date (Claude may get the format wrong). */
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Without accents or case, to compare names. */
const fold = (value: string) =>
  value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .trim()
    .toLowerCase();

/**
 * Claims the meeting to generate the summary, if nobody is generating it: pending (for over
 * `minAgeMs`) or stuck halfway. Returns false if there is nothing to do.
 */
async function claim(deps: SummaryDeps, meetingId: string, minAgeMs: number) {
  const now = deps.now();
  const claimed = await deps.db.meeting.updateMany({
    where: {
      id: meetingId,
      OR: [
        {
          summaryState: "PENDING",
          ...(minAgeMs > 0 && { summaryStateAt: { lt: new Date(now.getTime() - minAgeMs) } }),
        },
        {
          summaryState: "GENERATING",
          summaryStateAt: { lt: new Date(now.getTime() - STUCK_AFTER_MS) },
        },
      ],
    },
    data: { summaryState: "GENERATING", summaryStateAt: now, summaryAttempts: { increment: 1 } },
  });
  return claimed.count === 1;
}

/** Meeting date in the company's time zone, for the due dates ("by Friday"). */
function meetingDay(at: Date, timeZone: string) {
  return {
    date: new Intl.DateTimeFormat("en-CA", { timeZone, dateStyle: "short" }).format(at),
    weekday: new Intl.DateTimeFormat("en-US", { timeZone, weekday: "long" }).format(at),
  };
}

/** Generates the summary now (minAgeMs = 0) or only if it has been pending long enough. */
export async function generateSummary(deps: SummaryDeps, meetingId: string, minAgeMs = 0) {
  if (!(await claim(deps, meetingId, minAgeMs))) return "skipped" as const;

  const meeting = await deps.db.meeting.findUniqueOrThrow({
    where: { id: meetingId },
    include: {
      company: { select: { name: true, timeZone: true, defaultLocale: true, isDemo: true } },
      project: { select: { code: true, name: true, client: true } },
      participants: { select: { name: true, memberId: true } },
      segments: { orderBy: SEGMENT_ORDER },
    },
  });

  // Attendees from the company: whoever sent the assistant and the recognised participants (email,
  // name or link).
  const present = new Set([
    meeting.sentById,
    ...meeting.participants.map((p) => p.memberId).filter((id): id is string => !!id),
  ]);
  // Colleagues the summary can give tasks to: the attendees and those with the same name as a
  // participant or speaker (Recall.ai does not always know the emails).
  const names = new Set(
    [...meeting.participants.map((p) => p.name), ...meeting.segments.map((s) => s.speaker)].map(
      fold,
    ),
  );
  const members = await deps.db.member.findMany({
    where: { companyId: meeting.companyId, status: "ACTIVE" },
    select: { id: true, jobTitle: true, user: { select: { name: true } } },
    orderBy: { user: { name: "asc" } },
  });
  const colleagues = members
    .filter((m) => present.has(m.id) || names.has(fold(m.user.name)))
    .map((m, i) => ({ key: `C${i + 1}`, memberId: m.id, name: m.user.name, jobTitle: m.jobTitle }));

  const day = meetingDay(meeting.startAt ?? meeting.createdAt, meeting.company.timeZone);
  // Admin › Assistant and integrations: summary instructions, sections and language.
  const settings = effectiveSettings(
    meeting.company,
    await deps.db.companySettings.findUnique({ where: { companyId: meeting.companyId } }),
  );
  const input: SummaryInput = {
    language: settings.summaryLanguage ?? meeting.language ?? meeting.company.defaultLocale,
    companyInstructions: settings.summaryInstructions,
    include: settings.include,
    meeting: {
      title: meeting.title,
      titleIsDefault: meeting.titleIsDefault,
      ...day,
      timeZone: meeting.company.timeZone,
      project: meeting.project,
    },
    colleagues: colleagues.map(({ key, name, jobTitle }) => ({ key, name, jobTitle })),
    // The project's current brief: the most recent version, if it has text.
    projectBrief: meeting.projectId
      ? (
          await deps.db.projectBrief.findFirst({
            where: { companyId: meeting.companyId, projectId: meeting.projectId },
            orderBy: { number: "desc" },
            select: { text: true },
          })
        )?.text.trim() || null
      : null,
    participants: meeting.participants.map((p) => displayName(p.name)),
    segments: meeting.segments.map((s) => ({
      position: s.position,
      // For the AI, names as displayed ("Name Surname"); the original stays stored.
      speaker: displayName(s.speaker),
      startMs: s.startMs,
      text: s.text,
    })),
  };

  let output: SummaryOutput;
  let model: string | null;
  try {
    if (meeting.segments.length === 0) {
      // Nobody spoke: there is nothing to summarise (and no cost).
      output = { title: null, paragraphs: [], decisions: [], tasks: [] };
      model = null;
    } else {
      const claude = meeting.company.isDemo ? (deps.demoClaude ?? deps.claude) : deps.claude;
      ({ output, model } = await claude.summarize(input));
    }
  } catch (error) {
    console.error(`Claude: could not generate the summary of meeting ${meetingId}.`, error);
    // summaryAttempts already counts this attempt (claim).
    const giveUp = meeting.summaryAttempts >= MAX_ATTEMPTS;
    await deps.db.meeting.update({
      where: { id: meetingId },
      data: {
        summaryState: giveUp ? "FAILED" : "PENDING",
        summaryStateAt: deps.now(),
        // Gives up: the meeting becomes Ready with the transcript (the summary can be generated
        // again).
        ...(giveUp && meeting.status === "PROCESSING" && { status: "READY" }),
      },
    });
    return giveUp ? ("failed" as const) : ("retry" as const);
  }

  const bySegment = new Map(meeting.segments.map((s) => [s.position, s]));
  const decisions = output.decisions
    .map((d) => ({ ...d, text: d.text.trim() }))
    .filter((d) => d.text)
    .map((d) => {
      const segment = d.segment === null ? undefined : bySegment.get(d.segment);
      return {
        text: d.text,
        speaker: segment?.speaker ?? null,
        startMs: segment?.startMs ?? null,
        origin: "AI" as const,
        byId: null,
      };
    });
  const ownerOf = new Map(colleagues.map((c) => [c.key, c.memberId]));
  const paragraphs = output.paragraphs.map((p) => p.trim()).filter(Boolean);
  const title = meeting.titleIsDefault ? output.title?.trim().slice(0, 120) : null;

  const { notified, external } = await deps.db.$transaction(async (tx) => {
    // The project may have changed while the AI was writing: the tasks are created with the current
    // one (the same that auto-sharing uses). The lock makes anyone changing it now wait.
    await tx.$queryRaw`select id from "Meeting" where id = ${meetingId} for update`;
    const { projectId } = await tx.meeting.findUniqueOrThrow({
      where: { id: meetingId },
      select: { projectId: true },
    });
    const last = await tx.summaryVersion.findFirst({
      where: { meetingId },
      orderBy: { number: "desc" },
      select: { number: true },
    });
    await tx.summaryVersion.create({
      data: {
        companyId: meeting.companyId,
        meetingId,
        number: (last?.number ?? 0) + 1,
        authorId: null,
        changes: [{ code: "aiGenerated" }] satisfies Prisma.InputJsonValue,
        paragraphs,
        decisions,
        model,
      },
    });
    // The decisions mirror the current version.
    await tx.decision.deleteMany({ where: { meetingId } });
    await tx.decision.createMany({
      data: decisions.map((d, i) => ({
        companyId: meeting.companyId,
        meetingId,
        position: i + 1,
        text: d.text,
        speaker: d.speaker,
        startMs: d.startMs,
        origin: d.origin,
      })),
    });
    // AI tasks only once per meeting: generating again does not duplicate them, and a new version
    // after a summary already exists (project chosen later) adds no tasks.
    const hasAiTasks = await tx.task.count({ where: { meetingId, createdById: null } });
    if (!hasAiTasks && !last) {
      await tx.task.createMany({
        data: output.tasks
          .map((t) => ({ ...t, text: t.text.trim() }))
          .filter((t) => t.text)
          .map((t) => ({
            companyId: meeting.companyId,
            text: t.text.slice(0, 500),
            // With no colleague identified, it goes to whoever sent the assistant and, if the AI
            // said who will do it, "Mentioned: Name Surname".
            ownerId: (t.owner && ownerOf.get(t.owner)) || meeting.sentById,
            mentionedName:
              (t.owner && ownerOf.get(t.owner)) || !t.mentioned?.trim()
                ? null
                : displayName(t.mentioned.trim()).slice(0, 120),
            createdById: null,
            dueDate:
              t.dueDate && ISO_DAY.test(t.dueDate) ? new Date(`${t.dueDate}T00:00:00Z`) : null,
            notes: t.notes?.trim() || null,
            projectId,
            meetingId,
          })),
      });
    }
    await tx.meeting.update({
      where: { id: meetingId },
      data: {
        summaryState: "DONE",
        summaryStateAt: deps.now(),
        ...(meeting.status === "PROCESSING" && { status: "READY" }),
        ...(title && { title, titleIsDefault: false }),
      },
    });
    // "Summary ready" for the company's attendees, once.
    const notified = await tx.notification.count({
      where: { type: "SUMMARY_READY", entityType: "Meeting", entityId: meetingId },
    });
    if (!notified) {
      await tx.notification.createMany({
        data: [...present].map((recipientId) => ({
          companyId: meeting.companyId,
          recipientId,
          type: "SUMMARY_READY" as const,
          entityType: "Meeting",
          entityId: meetingId,
          data: { meeting: title || meeting.title },
        })),
      });
      // The first time it is ready: the auto-sharing rules.
      const shared = await applySharingRules(tx, meetingId);
      return { notified: [...present, ...shared.memberIds], external: shared.external };
    }
    return { notified: [], external: [] };
  });
  if (notified.length) deps.warn?.(notified);
  if (external.length) {
    try {
      await deps.emailExternals?.(meetingId, external);
    } catch (error) {
      console.error(`Auto-sharing meeting ${meetingId} by email failed.`, error);
    }
  }
  return "done" as const;
}

/** Marks the summary as pending (transcript just stored, or "Regenerate"). */
export async function requestSummary(db: PrismaClient, meetingId: string, now: Date) {
  await db.meeting.update({
    where: { id: meetingId },
    data: { summaryState: "PENDING", summaryStateAt: now, summaryAttempts: 0 },
  });
}

/**
 * Safety net: resumes the pending summaries (for over a minute) and those stuck halfway, of one
 * company or of all. A few at a time.
 */
export async function resumeSummaries(deps: SummaryDeps, companyId?: string, limit = 3) {
  const now = deps.now().getTime();
  const due = await deps.db.meeting.findMany({
    where: {
      ...(companyId && { companyId }),
      OR: [
        { summaryState: "PENDING", summaryStateAt: { lt: new Date(now - RETRY_AFTER_MS) } },
        { summaryState: "GENERATING", summaryStateAt: { lt: new Date(now - STUCK_AFTER_MS) } },
      ],
    },
    select: { id: true },
    orderBy: { summaryStateAt: "asc" },
    take: limit,
  });
  for (const meeting of due) {
    await generateSummary(deps, meeting.id, RETRY_AFTER_MS);
  }
  return due.length;
}
