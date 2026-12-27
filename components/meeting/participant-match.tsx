"use client";

import { useTransition } from "react";
import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import { showToast } from "@/components/shell/toaster";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useRouter } from "@/i18n/navigation";
import {
  associateParticipantAction,
  dissociateParticipantAction,
} from "@/server/actions/participants";

// Participants without an email: link to a colleague, or undo a link made by name. Only for those
// who can edit the meeting.

type Colleague = { id: string; name: string };

const LINK =
  "inline-flex items-center gap-0.5 rounded-sm text-xs text-primary outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/30 disabled:opacity-50";

export function AssociateMenu({
  meetingId,
  participantId,
  name,
  colleagues,
}: {
  meetingId: string;
  participantId: string;
  name: string;
  colleagues: Colleague[];
}) {
  const t = useTranslations("Meeting.participantMatch");
  const toasts = useTranslations("Toasts");
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const associate = (colleague: Colleague) =>
    startTransition(async () => {
      const result = await associateParticipantAction({
        meetingId,
        participantId,
        memberId: colleague.id,
      }).catch(() => null);
      if (!result?.ok) {
        showToast("error", toasts("saveFailed.title"), toasts("saveFailed.description"));
        return;
      }
      showToast(
        "success",
        t("associated.title"),
        t("associated.description", { name: colleague.name }),
      );
      router.refresh();
    });

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={pending}
        aria-label={t("associateLabel", { name })}
        className={LINK}
      >
        {pending ? t("saving") : t("associate")}
        <ChevronDown aria-hidden className="size-3" strokeWidth={1.5} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-80 max-w-72 overflow-y-auto">
        <p className="px-2 py-1.5 text-xs text-muted-foreground">{t("hint")}</p>
        {colleagues.map((c) => (
          <DropdownMenuItem key={c.id} onSelect={() => associate(c)}>
            {c.name}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function DissociateButton({
  meetingId,
  participantId,
  name,
}: {
  meetingId: string;
  participantId: string;
  name: string;
}) {
  const t = useTranslations("Meeting.participantMatch");
  const toasts = useTranslations("Toasts");
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const dissociate = () =>
    startTransition(async () => {
      const result = await dissociateParticipantAction({ meetingId, participantId }).catch(
        () => null,
      );
      if (!result?.ok) {
        showToast("error", toasts("saveFailed.title"), toasts("saveFailed.description"));
        return;
      }
      showToast("success", t("dissociated.title"), t("dissociated.description", { name }));
      router.refresh();
    });

  return (
    <button
      type="button"
      disabled={pending}
      aria-busy={pending}
      aria-label={t("dissociateLabel", { name })}
      className={LINK}
      onClick={dissociate}
    >
      {pending ? t("saving") : t("dissociate")}
    </button>
  );
}
