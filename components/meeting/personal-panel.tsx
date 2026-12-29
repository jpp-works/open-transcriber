"use client";

import { useRef, useState, useTransition } from "react";
import { RefreshCw, Sparkles, UserRound } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { InstructionsSheet } from "@/components/shell/instructions-sheet";
import { showToast } from "@/components/shell/toaster";
import { Button } from "@/components/ui/button";
import { useRouter } from "@/i18n/navigation";
import type { AppLocale } from "@/i18n/routing";
import { formatStamp } from "@/lib/format/dates";
import { generatePersonalSummaryAction } from "@/server/actions/personal";
import type { MeetingDetail } from "@/server/data/meeting-detail";
import { clock } from "./summary-section";

// "For me": before generating, what it is and which profile it uses; while generating, "Reading the
// transcript…"; then the paragraph, "Your action items", "Where you are mentioned" (quotes with
// speaker and minute, which open the transcript) and "Relevant to your work".

export function PersonalPanel({
  meetingId,
  personal,
  me,
  selfName,
  selfEmail,
  timeZone,
  onOpenAt,
}: {
  meetingId: string;
  personal: MeetingDetail["personal"];
  me: MeetingDetail["me"];
  selfName: string;
  selfEmail: string;
  timeZone: string;
  onOpenAt: (startMs: number) => void;
}) {
  const t = useTranslations("Meeting.personal");
  const locale = useLocale() as AppLocale;
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [instructionsOpen, setInstructionsOpen] = useState(false);
  const [instructions, setInstructions] = useState(me.instructions ?? "");
  const changeRef = useRef<HTMLButtonElement>(null);

  const generate = () =>
    startTransition(async () => {
      const result = await generatePersonalSummaryAction(meetingId).catch(() => null);
      if (!result?.ok) {
        showToast("error", t("failed.title"), t("failed.description"));
        return;
      }
      router.refresh();
    });

  const sheet = (
    <InstructionsSheet
      open={instructionsOpen}
      onOpenChange={setInstructionsOpen}
      initial={instructions}
      onSaved={setInstructions}
      returnFocus={() => changeRef.current?.focus()}
    />
  );

  if (pending) {
    return (
      <div className="flex flex-col items-center gap-3 px-6 py-14 text-center" role="status">
        <RefreshCw
          aria-hidden
          className="size-5 text-primary motion-safe:animate-spin"
          strokeWidth={1.5}
        />
        <p className="text-muted-foreground">{t("loading")}</p>
      </div>
    );
  }

  if (!personal) {
    return (
      <div className="flex flex-col items-center gap-3 px-6 py-10 text-center">
        <span
          aria-hidden
          className="inline-flex size-10 items-center justify-center rounded-full bg-status-tint text-primary"
        >
          <UserRound className="size-5" strokeWidth={1.5} />
        </span>
        <h3 className="text-base font-semibold">{t("title")}</h3>
        <p className="max-w-[480px] text-muted-foreground">{t("intro")}</p>
        <div className="mt-1 flex w-full max-w-[480px] flex-col gap-1 rounded-md border px-4 py-3 text-left">
          <span className="text-xs text-muted-foreground">{t("uses")}</span>
          <span className="text-sm">
            {[selfName, me.jobTitle, selfEmail].filter(Boolean).join(" · ")}
          </span>
          {!instructions && (
            <span className="text-xs text-muted-foreground">{t("noInstructions")}</span>
          )}
          <button
            ref={changeRef}
            type="button"
            onClick={() => setInstructionsOpen(true)}
            className="self-start rounded-sm text-[13px] font-medium text-primary outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/30"
          >
            {t("change")}
          </button>
        </div>
        <Button type="button" className="mt-2 h-10 gap-2 px-4" onClick={generate}>
          <Sparkles aria-hidden className="size-4" strokeWidth={1.5} />
          {t("generate")}
        </Button>
        <p className="text-xs text-muted-foreground">{t("footer")}</p>
        {sheet}
      </div>
    );
  }

  const { content } = personal;
  return (
    <div className="flex flex-col gap-6 p-6 max-md:p-4">
      <div className="flex items-center justify-between gap-4 max-md:flex-wrap max-md:gap-y-2">
        <span className="text-xs text-muted-foreground">
          {t("meta", {
            when: formatStamp(new Date(personal.createdAt), locale, new Date(), timeZone),
          })}
        </span>
        <Button type="button" variant="outline" className="h-9 gap-2 px-3" onClick={generate}>
          <RefreshCw aria-hidden className="size-4" strokeWidth={1.5} />
          {t("regenerate")}
        </Button>
      </div>
      <p className="max-w-[72ch] text-[15px] leading-6">{content.paragraph}</p>
      {content.yours.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">{t("yours")}</h3>
          <ul className="flex list-disc flex-col gap-1.5 pl-[18px] text-[15px] leading-6">
            {content.yours.map((item, i) => (
              <li key={i}>{item}</li>
            ))}
          </ul>
        </div>
      )}
      {content.mentions.length > 0 && (
        <div className="flex flex-col gap-3">
          <h3 className="text-sm font-semibold">{t("mentions")}</h3>
          {content.mentions.map((m, i) => (
            <div key={i} className="flex flex-col gap-0.5">
              <span className="text-xs text-muted-foreground">
                {m.speaker} ·{" "}
                <button
                  type="button"
                  onClick={() => onOpenAt(m.startMs)}
                  className="rounded-sm font-mono text-xs text-primary outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/30"
                >
                  {clock(m.startMs)}
                </button>
              </span>
              <span className="text-[15px] leading-6">{t("quote", { text: m.quote })}</span>
            </div>
          ))}
        </div>
      )}
      {content.relevant.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">{t("relevant")}</h3>
          <ul className="flex list-disc flex-col gap-1.5 pl-[18px] text-[15px] leading-6">
            {content.relevant.map((item, i) => (
              <li key={i}>{item}</li>
            ))}
          </ul>
        </div>
      )}
      <p className="border-t pt-4 text-xs text-muted-foreground">{t("note")}</p>
    </div>
  );
}
