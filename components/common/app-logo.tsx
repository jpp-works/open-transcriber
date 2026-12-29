import { cn } from "@/lib/utils";

// Provisional logo: a `primary` square with a 5-bar audio wave, and the name in lower case. "auth":
// sign-in screens (32 px, name at 24 px). "bar": top bar (28 px).

export function AppMark({
  size = "bar",
  className,
}: {
  size?: "auth" | "bar";
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-logo bg-primary text-primary-foreground",
        size === "auth" ? "size-8" : "size-7",
        className,
      )}
    >
      <svg
        width={size === "auth" ? 18 : 16}
        height={size === "auth" ? 18 : 16}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
      >
        <path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 11v2" />
      </svg>
    </span>
  );
}

export function AppLogo({ name, size = "bar" }: { name: string; size?: "auth" | "bar" }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-3">
      <AppMark size={size} />
      <span
        className={cn(
          "font-semibold",
          size === "auth" ? "text-2xl tracking-[-0.01em]" : "text-base tracking-[-0.01em]",
        )}
      >
        {name}
      </span>
    </span>
  );
}
