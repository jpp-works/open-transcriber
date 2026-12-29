"use client";

import { Suspense, useEffect } from "react";
import { CircleAlert, CircleCheck, CircleX, Info, X } from "lucide-react";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { Toaster as SonnerToaster, toast } from "sonner";
import { FLASH_COOKIE, FLASH_MAX_AGE, parseFlash, type Flash } from "@/lib/flash";
import { cn } from "@/lib/utils";

// Toasts: bottom right corner, 4.5 s, at most 3 visible, four types. Sonner handles the queue and
// repositioning; the card is ours, with the tokens. The animations (rises 16 px on entry, leaves to
// the right) are in globals.css.

export type ToastKind = "success" | "warning" | "info" | "error";

const ICONS = {
  success: { Icon: CircleCheck, className: "text-success" },
  warning: { Icon: CircleAlert, className: "text-warning" },
  info: { Icon: Info, className: "text-primary" },
  error: { Icon: CircleX, className: "text-destructive" },
} as const;

function ToastCard({
  id,
  kind,
  title,
  description,
  celebrate,
}: {
  id: string | number;
  kind: ToastKind;
  title: string;
  description?: string;
  celebrate?: boolean;
}) {
  const t = useTranslations("Toasts");
  const { Icon, className } = ICONS[kind];
  return (
    <div
      data-kind={kind}
      className="flex w-(--width) max-w-[calc(100vw-2rem)] items-start gap-3 rounded-lg border bg-card py-3.5 pr-3.5 pl-4 font-sans text-sm text-card-foreground shadow-float"
    >
      <Icon
        aria-hidden
        className={cn(
          "mt-px size-[18px] shrink-0",
          className,
          // The tick is drawn in 400 ms.
          celebrate && "[&_path]:animate-check-draw [&_path]:[stroke-dasharray:24]",
        )}
        strokeWidth={1.5}
      />
      <div className="min-w-0 flex-1">
        <div className="font-semibold">{title}</div>
        {description && <div className="text-xs text-muted-foreground">{description}</div>}
      </div>
      <button
        type="button"
        aria-label={t("close")}
        onClick={() => toast.dismiss(id)}
        className="inline-flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors duration-(--duration-fast) hover:bg-accent hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/30"
      >
        <X aria-hidden className="size-3.5" strokeWidth={1.5} />
      </button>
    </div>
  );
}

/**
 * Shows a toast. The texts arrive already translated. `celebrate` draws the tick. With `id`, a new
 * toast with the same id replaces the previous one instead of piling up.
 */
export function showToast(
  kind: ToastKind,
  title: string,
  description?: string,
  options: { celebrate?: boolean; id?: string } = {},
) {
  toast.custom(
    (id) => (
      <ToastCard
        id={id}
        kind={kind}
        title={title}
        description={description}
        celebrate={options.celebrate}
      />
    ),
    options.id ? { id: options.id } : undefined,
  );
}

/** Leaves a notice for the next page (see lib/flash.ts). */
export function setFlash(flash: Flash) {
  document.cookie = `${FLASH_COOKIE}=${encodeURIComponent(JSON.stringify(flash))}; path=/; max-age=${FLASH_MAX_AGE}; samesite=lax`;
}

function takeFlash(): Flash | null {
  const entry = document.cookie.split("; ").find((c) => c.startsWith(`${FLASH_COOKIE}=`));
  if (!entry) return null;
  document.cookie = `${FLASH_COOKIE}=; path=/; max-age=0; samesite=lax`;
  try {
    return parseFlash(decodeURIComponent(entry.slice(FLASH_COOKIE.length + 1)));
  } catch {
    return null;
  }
}

/** Shows the notice left by the previous action, on every URL change. */
function FlashToasts() {
  const t = useTranslations("Toasts");
  const root = useTranslations();
  const pathname = usePathname();

  useEffect(() => {
    const flash = takeFlash();
    if (!flash) return;
    if (flash.kind === "signedIn") {
      showToast("success", t("signedIn.title"), t("signedIn.description", { name: flash.name }));
    } else if (flash.kind === "signedOut") {
      showToast("info", t("signedOut"));
    } else if (flash.kind === "calendar") {
      // Return from Microsoft or Google (the texts come from the root provider).
      if (flash.target === "invites") {
        if (flash.ok) showToast("success", root("Management.assistant.invite.connectedToast"));
        else showToast("error", root("Management.assistant.invite.connectFailed"));
      } else if (flash.ok) {
        showToast("success", root("Shell.calendar.toasts.on"));
      } else {
        showToast(
          "error",
          root("Shell.calendar.toasts.failed.title"),
          root("Shell.calendar.toasts.failed.description"),
        );
      }
    } else {
      // Switching language several times in a row leaves a single toast, in the final language
      // (with several, the positions got mixed up and left an empty gap).
      showToast("success", t("localeChanged"), undefined, { id: "locale-changed" });
    }
  }, [pathname, t, root]);

  return null;
}

export function Toaster() {
  const t = useTranslations("Toasts");
  return (
    <>
      <SonnerToaster
        position="bottom-right"
        expand
        visibleToasts={3}
        duration={4500}
        gap={8}
        // Above the tabs, which on a phone sit at the bottom of the screen.
        offset={{
          right: "max(24px, env(safe-area-inset-right))",
          bottom: "calc(24px + var(--tab-bar))",
        }}
        mobileOffset={{ left: 16, right: 16, bottom: "calc(16px + var(--tab-bar))" }}
        containerAriaLabel={t("region")}
        style={{ "--width": "360px" } as React.CSSProperties}
      />
      {/* usePathname: on routes with parameters it is only known in the browser. */}
      <Suspense fallback={null}>
        <FlashToasts />
      </Suspense>
    </>
  );
}
