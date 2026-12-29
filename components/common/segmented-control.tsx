"use client";

import { cn } from "@/lib/utils";

// Segmented button group (PT/EN switcher): secondary background, the selected one in card. 30 px on
// the sign-in screen, 28 px inside menus.
export function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
  size = "default",
  className,
}: {
  label: string;
  value: T | undefined;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  disabled?: boolean;
  size?: "default" | "sm";
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn("inline-flex gap-0.5 rounded-full bg-secondary p-[3px]", className)}
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            disabled={disabled}
            onClick={() => !active && onChange(option.value)}
            className={cn(
              "min-w-10 rounded-full px-2.5 text-xs font-semibold text-foreground max-md:grow max-md:whitespace-nowrap transition-colors duration-(--duration-fast) ease-out",
              size === "sm" ? "h-7" : "h-[30px] max-md:h-9",
              active ? "bg-card" : "bg-transparent hover:bg-card/60",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
