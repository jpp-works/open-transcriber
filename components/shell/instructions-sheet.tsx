"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { SubmitButton } from "@/components/auth/auth-card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetBody,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { setSummaryInstructionsAction } from "@/server/actions/profile";
import { showToast } from "./toaster";

/** The same limit the server accepts (server/actions/profile.ts). */
const MAX_LENGTH = 2000;

// "My summary instructions": side panel from the profile menu, with free text used only by "For
// me". On close, focus returns to the avatar.
export function InstructionsSheet({
  open,
  onOpenChange,
  initial,
  onSaved,
  returnFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initial: string;
  onSaved: (text: string) => void;
  returnFocus: () => void;
}) {
  const t = useTranslations("Shell.instructions");
  const toasts = useTranslations("Toasts");
  const [draft, setDraft] = useState(initial);
  const [pending, startTransition] = useTransition();

  // Closing without saving (Cancel, ✕, Esc or a click outside) discards the draft: next time the
  // saved text appears. The panel is opened from outside (profile menu), so the reset happens on
  // close.
  const setOpen = (next: boolean) => {
    if (!next) setDraft(initial);
    onOpenChange(next);
  };

  const onSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    startTransition(async () => {
      const result = await setSummaryInstructionsAction(draft).catch(() => ({ ok: false }));
      if (!result.ok) {
        showToast("error", toasts("saveFailed.title"), toasts("saveFailed.description"));
        return;
      }
      const saved = draft.trim();
      onSaved(saved);
      setDraft(saved);
      onOpenChange(false);
      showToast(
        "success",
        toasts("instructionsSaved.title"),
        toasts("instructionsSaved.description"),
      );
    });
  };

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetContent
        closeLabel={t("close")}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus();
        }}
      >
        <SheetHeader>
          <SheetTitle>{t("title")}</SheetTitle>
          <SheetDescription>{t("help")}</SheetDescription>
        </SheetHeader>

        <SheetBody>
          <form id="summary-instructions" onSubmit={onSubmit} className="flex flex-col gap-1.5">
            <Label htmlFor="summary-instructions-text">{t("label")}</Label>
            <Textarea
              id="summary-instructions-text"
              value={draft}
              maxLength={MAX_LENGTH}
              rows={7}
              placeholder={t("placeholder")}
              onChange={(event) => setDraft(event.target.value)}
              aria-describedby="summary-instructions-note"
            />
            <span id="summary-instructions-note" className="text-xs text-muted-foreground">
              {t("note")}
            </span>
          </form>
        </SheetBody>

        <SheetFooter>
          <SheetClose asChild>
            <Button type="button" variant="ghost" className="h-10 px-3.5">
              {t("cancel")}
            </Button>
          </SheetClose>
          <SubmitButton
            form="summary-instructions"
            pending={pending}
            pendingLabel={t("saving")}
            className="h-10 w-auto px-4.5"
          >
            {t("save")}
          </SubmitButton>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
