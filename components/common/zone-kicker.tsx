import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

// Zone label above each screen's title (`kicker`): upper case, 11/16 at 700 with 0.1em, in a pill
// with the zone's colour. Hidden from screen readers because it repeats the active tab of the top
// bar.
export type Zone = "agenda" | "history" | "tasks" | "meeting" | "management";

const ZONE: Record<Zone, string> = {
  agenda: "bg-blue-tint text-primary",
  history: "bg-blue-tint text-primary",
  tasks: "bg-green-tint text-success-strong",
  meeting: "bg-amber-tint text-warning",
  management: "bg-secondary text-muted-foreground",
};

export function ZoneKicker({ zone, className }: { zone: Zone; className?: string }) {
  const t = useTranslations("Shell.zone");
  return (
    <p
      aria-hidden
      data-zone={zone}
      // Size and colour stay outside cn: it takes text-kicker for a colour and drops it.
      className={`${cn("mb-2.5 w-fit rounded-full px-3 py-[5px] uppercase", className)} text-kicker ${ZONE[zone]}`}
    >
      {t(zone)}
    </p>
  );
}
