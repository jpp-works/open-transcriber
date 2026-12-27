import { cn } from "@/lib/utils";

// Shared top bar: 64 px, card background, bottom outline, 32 px margin. Brand and tabs on the left;
// bell and avatar on the right. Built once and used in every area; never moves when switching
// screens.
export function TopBar({
  start,
  end,
  className,
}: {
  start: React.ReactNode;
  end?: React.ReactNode;
  className?: string;
}) {
  return (
    <header
      className={cn(
        "relative z-20 flex min-h-16 items-center gap-6 border-b bg-card px-8",
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-6 self-stretch">{start}</div>
      {end && <div className="flex flex-none items-center gap-1">{end}</div>}
    </header>
  );
}
