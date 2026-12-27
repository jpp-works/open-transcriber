import "server-only";
import { createTranslator } from "next-intl";
import type { AppLocale } from "@/i18n/routing";
import en from "@/messages/en.json";
import pt from "@/messages/pt.json";
import { formatLongDate, formatMeetingDay, formatTime } from "@/lib/format/dates";
import { displayName } from "@/lib/format/names";
import type { ScopedDb } from "@/server/data/scoped";
import { clock } from "@/server/integrations/anthropic/prompt";
import { contentOf } from "@/server/meetings/versions";
import type { TemplateField } from "@/server/templates/template";
import { fileNameOf } from "./document";

// What goes into each field of the minutes template: the same content as the standard Word export
// (server/exports/document.ts), one text per field, with one line per decision, task, participant
// or note. "For me" and the transcript never go in.

/** Strips the control characters and non-characters XML does not accept. */
export const xmlSafe = (text: string) =>
  text.replace(
    /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
    "",
  );

export async function templateData(
  db: ScopedDb,
  meetingId: string,
  options: { locale: AppLocale; timeZone: string },
): Promise<{ data: Record<TemplateField, string>; fileName: string }> {
  const t = createTranslator({
    locale: options.locale,
    messages: options.locale === "en" ? en : pt,
    namespace: "Meeting.exportDoc",
  });
  const { locale, timeZone } = options;
  const meeting = await db.meeting.findFirstOrThrow({
    where: { id: meetingId },
    include: {
      project: { select: { code: true, name: true, client: true } },
      participants: {
        orderBy: { name: "asc" },
        include: { member: { select: { user: { select: { name: true } } } } },
      },
      summaryVersions: { orderBy: { number: "desc" }, take: 1 },
      tasks: {
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        include: { owner: { select: { user: { select: { name: true } } } } },
      },
    },
  });
  const at = meeting.startAt ?? meeting.createdAt;
  // The same order as the standard Word export: colleagues first, then by displayed name.
  const people = meeting.participants
    .map((p) => ({ colleague: !!p.member, name: p.member?.user.name ?? displayName(p.name) }))
    .sort((a, b) => Number(b.colleague) - Number(a.colleague) || a.name.localeCompare(b.name, "pt"))
    .map((p) => p.name);
  const version = meeting.summaryVersions[0];
  const content = version ? contentOf(version) : null;
  const decisions = content?.decisions ?? [];

  const data: Record<TemplateField, string> = {
    titulo: meeting.title,
    data: formatMeetingDay(at, locale, timeZone),
    hora: [meeting.startAt, meeting.endAt]
      .filter((d): d is Date => !!d)
      .map((d) => formatTime(d, locale, timeZone))
      .join(" – "),
    projeto: meeting.project ? `${meeting.project.code} · ${meeting.project.name}` : "",
    cliente: meeting.project?.client ?? "",
    participantes: people.join("\n"),
    resumo: (content?.paragraphs ?? []).join("\n\n"),
    decisoes: decisions.length
      ? decisions
          .map((d, i) => {
            const detail = [
              d.speaker && displayName(d.speaker),
              d.startMs !== null ? clock(d.startMs) : null,
            ]
              .filter(Boolean)
              .join(" · ");
            return `${i + 1}. ${d.text}${detail ? ` (${detail})` : ""}`;
          })
          .join("\n")
      : t("noDecisions"),
    tarefas: meeting.tasks.length
      ? meeting.tasks
          .map((task) => {
            const detail = [
              task.owner.user.name,
              task.mentionedName && t("mentioned", { name: task.mentionedName }),
              task.status === "DONE"
                ? t("done")
                : task.dueDate
                  ? formatLongDate(task.dueDate.toISOString().slice(0, 10), locale)
                  : t("noDue"),
            ]
              .filter(Boolean)
              .join(" · ");
            return `${task.text} — ${detail}`;
          })
          .join("\n")
      : t("noTasks"),
    notas: (content?.notes ?? []).map((n) => n.text).join("\n"),
  };
  // Characters Word's XML does not accept (they may come from the calendar or Recall.ai) would make
  // the whole minutes fail: they are removed.
  for (const field of Object.keys(data) as TemplateField[]) data[field] = xmlSafe(data[field]);
  return {
    data,
    fileName: fileNameOf(meeting.title, new Intl.DateTimeFormat("en-CA", { timeZone }).format(at)),
  };
}
