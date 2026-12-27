import "server-only";
import { createTranslator } from "next-intl";
import type { AppLocale } from "@/i18n/routing";
import en from "@/messages/en.json";
import pt from "@/messages/pt.json";
import { formatLongDate, formatMeetingDay, formatTime } from "@/lib/format/dates";
import { displayName } from "@/lib/format/names";
import { clock } from "@/server/integrations/anthropic/prompt";
import { PLATFORM_LABEL } from "@/server/meetings/platform";
import { SEGMENT_ORDER } from "@/server/meetings/segments";
import { contentOf } from "@/server/meetings/versions";
import type { ScopedDb } from "@/server/data/scoped";

// Export (generated on the spot, never stored): the current version of the summary, the decisions,
// the notes and the tasks, with the full transcript if requested. A neutral document, later written
// as Markdown, Word or PDF (formats.ts), in the language of whoever exports.

export type ExportBlock =
  | { kind: "paragraph"; text: string }
  | { kind: "numbered"; text: string; detail?: string }
  | { kind: "bullet"; text: string; detail?: string }
  | { kind: "line"; label: string; text: string };

export type ExportDocument = {
  title: string;
  /** Lines below the title (date and time, platform, participants, project). */
  meta: string[];
  sections: { heading: string; blocks: ExportBlock[] }[];
  /** File name without extension. */
  fileName: string;
};

/** Safe file name: no accents, only letters, numbers and hyphens. */
export function fileNameOf(title: string, date: string) {
  const slug = title
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return `${date}-${slug || "reuniao"}`;
}

export async function buildExport(
  db: ScopedDb,
  meetingId: string,
  options: { locale: AppLocale; timeZone: string; transcript: boolean },
): Promise<ExportDocument> {
  // Outside the pages (/api URL): translations read directly, as in the emails.
  const t = createTranslator({
    locale: options.locale,
    messages: options.locale === "en" ? en : pt,
    namespace: "Meeting.exportDoc",
  });
  const meeting = await db.meeting.findFirstOrThrow({
    where: { id: meetingId },
    include: {
      project: { select: { code: true, name: true } },
      participants: {
        orderBy: { name: "asc" },
        include: { member: { select: { user: { select: { name: true } } } } },
      },
      summaryVersions: { orderBy: { number: "desc" }, take: 1 },
      tasks: {
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        include: { owner: { select: { user: { select: { name: true } } } } },
      },
      segments: options.transcript ? { orderBy: SEGMENT_ORDER } : false,
    },
  });
  const at = meeting.startAt ?? meeting.createdAt;
  const { locale, timeZone } = options;
  const when = [
    formatMeetingDay(at, locale, timeZone),
    [meeting.startAt, meeting.endAt]
      .filter((d): d is Date => !!d)
      .map((d) => formatTime(d, locale, timeZone))
      .join(" – "),
  ]
    .filter(Boolean)
    .join(" · ");
  // The same order as the meeting screen (colleagues first, then by displayed name), but only with
  // Recall.ai's list: the screen also adds whoever sent the assistant, if missing. Separated by " ·
  // ", because Teams names ("Surname, Name") already contain commas.
  const people = meeting.participants
    .map((p) => ({ colleague: !!p.member, name: p.member?.user.name ?? displayName(p.name) }))
    .sort((a, b) => Number(b.colleague) - Number(a.colleague) || a.name.localeCompare(b.name, "pt"))
    .map((p) => p.name);
  const meta = [
    `${when} · ${PLATFORM_LABEL[meeting.platform]}`,
    meeting.project
      ? t("project", { code: meeting.project.code, name: meeting.project.name })
      : t("noProject"),
    ...(people.length ? [t("participants", { names: people.join(" · ") })] : []),
  ];

  const version = meeting.summaryVersions[0];
  const content = version ? contentOf(version) : null;
  const sections: ExportDocument["sections"] = [];
  if (content) {
    sections.push({
      heading: t("summary", { number: version!.number }),
      blocks: content.paragraphs.map((text) => ({ kind: "paragraph" as const, text })),
    });
    sections.push({
      heading: t("decisions"),
      blocks: content.decisions.length
        ? content.decisions.map((d) => ({
            kind: "numbered" as const,
            text: d.text,
            ...((d.speaker || d.startMs !== null) && {
              detail: [
                d.speaker && displayName(d.speaker),
                d.startMs !== null ? clock(d.startMs) : null,
              ]
                .filter(Boolean)
                .join(" · "),
            }),
          }))
        : [{ kind: "paragraph", text: t("noDecisions") }],
    });
    if (content.notes.length) {
      sections.push({
        heading: t("notes"),
        blocks: content.notes.map((n) => ({ kind: "bullet" as const, text: n.text })),
      });
    }
  }
  sections.push({
    heading: t("tasks"),
    blocks: meeting.tasks.length
      ? meeting.tasks.map((task) => ({
          kind: "bullet" as const,
          text: task.text,
          detail: [
            task.owner.user.name,
            task.mentionedName && t("mentioned", { name: task.mentionedName }),
            task.status === "DONE"
              ? t("done")
              : task.dueDate
                ? formatLongDate(task.dueDate.toISOString().slice(0, 10), locale)
                : t("noDue"),
          ]
            .filter(Boolean)
            .join(" · "),
        }))
      : [{ kind: "paragraph", text: t("noTasks") }],
  });
  if (options.transcript && meeting.segments) {
    sections.push({
      heading: t("transcript"),
      blocks: meeting.segments.map((s) => ({
        kind: "line" as const,
        label: `${clock(s.startMs)} ${displayName(s.speaker)}`,
        text: s.text,
      })),
    });
  }
  return {
    title: meeting.title,
    meta,
    sections,
    fileName: fileNameOf(meeting.title, new Intl.DateTimeFormat("en-CA", { timeZone }).format(at)),
  };
}
