"use client";

import { useEffect, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { showToast } from "@/components/shell/toaster";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { useRouter } from "@/i18n/navigation";
import {
  applyProjectSharingAction,
  declineProjectQuestionAction,
  regenerateWithProjectContextAction,
  summaryStateAction,
} from "@/server/actions/project-questions";
import type { ProjectQuestions } from "@/server/meetings/project-questions";

// The two questions after choosing the project of an already summarised meeting: one at a time,
// first "generate again with the context", then "apply auto-sharing". Closing with Esc or "Not now"
// counts as "no". After "Generate again", sharing waits for the new version (that is the one
// emailed).

export type AskedProject = { meetingId: string; projectId: string; questions: ProjectQuestions };

export function ProjectQuestionsDialog({
  asked,
  onDone,
}: {
  asked: AskedProject;
  onDone: () => void;
}) {
  const t = useTranslations("Meeting.projectQuestions");
  const toasts = useTranslations("Toasts");
  const router = useRouter();
  const [step, setStep] = useState<"regenerate" | "sharing">(
    asked.questions.regenerate ? "regenerate" : "sharing",
  );
  const [pending, startTransition] = useTransition();
  // State of the new summary, while the sharing question waits for it.
  const [waiting, setWaiting] = useState<"waiting" | "failed" | null>(null);
  const ids = { meetingId: asked.meetingId, projectId: asked.projectId };

  useEffect(() => {
    if (waiting !== "waiting") return;
    const timer = setInterval(async () => {
      const result = await summaryStateAction(asked.meetingId).catch(() => null);
      if (result?.ok && result.state === "DONE") setWaiting(null);
      if (result?.ok && result.state === "FAILED") setWaiting("failed");
    }, 2000);
    return () => clearInterval(timer);
  }, [waiting, asked.meetingId]);

  const next = (regenerating = false) => {
    if (step === "regenerate" && asked.questions.sharing) {
      if (regenerating) setWaiting("waiting");
      setStep("sharing");
    } else {
      onDone();
      router.refresh();
    }
  };
  const failed = () =>
    showToast("error", toasts("saveFailed.title"), toasts("saveFailed.description"));

  const decline = () =>
    startTransition(async () => {
      await declineProjectQuestionAction({ ...ids, question: step }).catch(() => null);
      next();
    });

  const accept = () =>
    startTransition(async () => {
      if (step === "regenerate") {
        const result = await regenerateWithProjectContextAction(ids).catch(() => null);
        if (!result?.ok) failed();
        else {
          showToast("success", t("regenerate.done"));
          router.refresh();
        }
        next(!!result?.ok);
        return;
      } else {
        const result = await applyProjectSharingAction(ids).catch(() => null);
        if (!result?.ok) failed();
        else
          showToast(
            "success",
            t("sharing.done", { colleagues: result.colleagues, emails: result.emails }),
          );
      }
      next();
    });

  const sharing = asked.questions.sharing;
  return (
    <AlertDialog open onOpenChange={(open) => !open && !pending && decline()}>
      <AlertDialogContent data-testid="project-question">
        <AlertDialogHeader>
          <AlertDialogTitle>
            {step === "regenerate" ? t("regenerate.title") : t("sharing.title")}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {step === "regenerate"
              ? t("regenerate.body")
              : t("sharing.body", {
                  colleagues: sharing?.colleagues ?? 0,
                  emails: sharing?.emails ?? 0,
                })}
            {step === "regenerate" &&
              asked.questions.regenerate?.editedByHand &&
              ` ${t("regenerate.editedByHand")}`}
            {step === "sharing" && waiting && ` ${t(`sharing.${waiting}`)}`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>{t("no")}</AlertDialogCancel>
          <Button onClick={accept} disabled={pending || (step === "sharing" && !!waiting)}>
            {(pending || (step === "sharing" && waiting === "waiting")) && (
              <Loader2 aria-hidden className="size-4 motion-safe:animate-spin" />
            )}
            {pending
              ? t("working")
              : step === "regenerate"
                ? t("regenerate.yes")
                : t("sharing.yes")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
