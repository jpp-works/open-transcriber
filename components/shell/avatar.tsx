import { initials } from "@/lib/format/initials";
import { cn } from "@/lib/utils";

/**
 * Circle with the initials (32 px, primary). The initials come from CSS (content): they are
 * decoration, and the button around it carries the full name ("Profile menu for Ana Ribeiro"), so
 * it does not have to repeat visible text (WCAG 2.5.3).
 */
export function Avatar({ name, className }: { name: string; className?: string }) {
  return (
    <span
      aria-hidden
      data-initials={initials(name)}
      className={cn(
        "inline-flex size-8 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground before:content-[attr(data-initials)]",
        className,
      )}
    />
  );
}
