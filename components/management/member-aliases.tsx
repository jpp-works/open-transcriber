"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { showToast } from "@/components/shell/toaster";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useRouter } from "@/i18n/navigation";
import { displayName } from "@/lib/format/names";
import { removeAliasAction } from "@/server/actions/participants";

// Admin › Users: participant names without an email that are linked to this person. Removing one
// undoes the meetings where it linked them.

export function MemberAliases({
  aliases,
}: {
  aliases: { id: string; name: string; rejected: boolean }[];
}) {
  const t = useTranslations("Management.users.sheet.aliases");
  const toasts = useTranslations("Toasts");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  // Removing takes away access to several meetings: asks for confirmation.
  const linked = aliases.filter((a) => !a.rejected);
  const rejected = aliases.filter((a) => a.rejected);
  const [confirm, setConfirm] = useState<{ id: string; name: string } | null>(null);

  const remove = (id: string, name: string) =>
    startTransition(async () => {
      const result = await removeAliasAction({ aliasId: id }).catch(() => null);
      if (!result?.ok) {
        showToast("error", toasts("saveFailed.title"), toasts("saveFailed.description"));
        return;
      }
      showToast("success", t("removed", { name }));
      router.refresh();
    });

  return (
    <section aria-labelledby="member-aliases" className="flex flex-col gap-2 border-t pt-4">
      <h3 id="member-aliases" className="text-sm font-medium">
        {t("title")}
      </h3>
      <p className="text-xs text-muted-foreground">{t("help")}</p>
      {linked.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("empty")}</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {linked.map((a) => {
            const name = displayName(a.name);
            return (
              <li key={a.id} className="flex items-center justify-between gap-3 text-sm">
                <span className="truncate">{name}</span>
                <button
                  type="button"
                  disabled={pending}
                  aria-label={t("removeLabel", { name })}
                  className="shrink-0 rounded-sm text-xs text-primary outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/30 disabled:opacity-50"
                  onClick={() => setConfirm({ id: a.id, name })}
                >
                  {t("remove")}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {rejected.length > 0 && (
        <>
          <h4 id="member-not-aliases" className="pt-2 text-sm font-medium">
            {t("rejectedTitle")}
          </h4>
          <p className="text-xs text-muted-foreground">{t("rejectedHelp")}</p>
          <ul aria-labelledby="member-not-aliases" className="flex flex-col gap-1.5">
            {rejected.map((a) => {
              const name = displayName(a.name);
              return (
                <li key={a.id} className="flex items-center justify-between gap-3 text-sm">
                  <span className="truncate">{name}</span>
                  <button
                    type="button"
                    disabled={pending}
                    aria-label={t("removeLabel", { name })}
                    className="shrink-0 rounded-sm text-xs text-primary outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/30 disabled:opacity-50"
                    onClick={() => remove(a.id, name)}
                  >
                    {t("remove")}
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
      <AlertDialog open={!!confirm} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("confirm.title", { name: confirm?.name ?? "" })}</AlertDialogTitle>
            <AlertDialogDescription>{t("confirm.description")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("confirm.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (confirm) remove(confirm.id, confirm.name);
                setConfirm(null);
              }}
            >
              {t("confirm.confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
