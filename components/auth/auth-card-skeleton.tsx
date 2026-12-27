import { Skeleton } from "@/components/ui/skeleton";
import { AuthCard } from "./auth-card";

/** Skeleton of the sign-in card: same shape, no jumps while loading. */
export function AuthCardSkeleton({ fields = 1 }: { fields?: number }) {
  return (
    <AuthCard aria-hidden>
      <Skeleton className="h-6 w-2/3 rounded-sm" />
      <Skeleton className="h-4 w-full rounded-sm" />
      {Array.from({ length: fields }, (_, i) => (
        <div key={i} className="flex flex-col gap-1.5">
          <Skeleton className="h-4 w-16 rounded-sm" />
          <Skeleton className="h-10 w-full" />
        </div>
      ))}
      <Skeleton className="h-11 w-full" />
    </AuthCard>
  );
}
