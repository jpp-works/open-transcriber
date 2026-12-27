import type { PrismaClient } from "@/generated/prisma/client";
import { displayName } from "@/lib/format/names";
import type { SummaryClient } from "@/server/integrations/anthropic/types";
import { SEGMENT_ORDER } from "./segments";

// "For me": generated only when the person asks, from the transcript, with their own instructions
// and profile (never the company's), in their app language. Only they see it; "Generate again"
// replaces it.

export type PersonalContent = {
  paragraph: string;
  yours: string[];
  mentions: { speaker: string; startMs: number; quote: string }[];
  relevant: string[];
};

export type PersonalDeps = { db: PrismaClient; claude: SummaryClient; now: () => Date };

export async function generatePersonalSummary(
  deps: PersonalDeps,
  input: { companyId: string; memberId: string; meetingId: string; language: "pt" | "en" },
) {
  const [meeting, member] = await Promise.all([
    deps.db.meeting.findFirstOrThrow({
      where: { id: input.meetingId, companyId: input.companyId },
      include: {
        company: { select: { timeZone: true } },
        segments: { orderBy: SEGMENT_ORDER },
      },
    }),
    deps.db.member.findFirstOrThrow({
      where: { id: input.memberId, companyId: input.companyId },
      select: {
        jobTitle: true,
        summaryInstructions: true,
        user: { select: { name: true, email: true } },
      },
    }),
  ]);
  const at = meeting.startAt ?? meeting.createdAt;
  const timeZone = meeting.company.timeZone;
  const { output, model } = await deps.claude.personal({
    language: input.language,
    person: { name: member.user.name, email: member.user.email, jobTitle: member.jobTitle },
    instructions: member.summaryInstructions,
    meeting: {
      title: meeting.title,
      date: new Intl.DateTimeFormat("en-CA", { timeZone }).format(at),
      weekday: new Intl.DateTimeFormat("en-US", { timeZone, weekday: "long" }).format(at),
    },
    segments: meeting.segments.map((s) => ({
      position: s.position,
      speaker: displayName(s.speaker),
      startMs: s.startMs,
      text: s.text,
    })),
  });

  // Speaker and minute come from the utterance pointed to (never from Claude); non-existent
  // utterances are dropped.
  const bySegment = new Map(meeting.segments.map((s) => [s.position, s]));
  const content: PersonalContent = {
    paragraph: output.paragraph.trim(),
    yours: output.yours.map((y) => y.trim()).filter(Boolean),
    mentions: output.mentions.flatMap((m) => {
      const segment = bySegment.get(m.segment);
      const quote = m.quote.trim();
      return segment && quote
        ? [{ speaker: segment.speaker, startMs: segment.startMs, quote }]
        : [];
    }),
    relevant: output.relevant.map((r) => r.trim()).filter(Boolean),
  };
  return deps.db.personalSummary.upsert({
    where: { meetingId_memberId: { meetingId: meeting.id, memberId: input.memberId } },
    create: {
      companyId: input.companyId,
      meetingId: meeting.id,
      memberId: input.memberId,
      content,
      language: input.language,
      model,
    },
    update: { content, language: input.language, model, createdAt: deps.now() },
  });
}
