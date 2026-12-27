import { Skeleton } from "@/components/ui/skeleton";

// Skeleton of the developer panel: title, four KPIs and the table.
export function DeveloperSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-hidden>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <Skeleton className="h-8 w-36 rounded-sm" />
          <Skeleton className="h-5 w-[520px] max-w-full rounded-sm" />
        </div>
        <Skeleton className="h-10 w-36 rounded-md" />
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-[124px] rounded-lg" />
        ))}
      </div>
      <div className="rounded-lg border bg-card">
        <div className="flex gap-2 border-b px-5 py-3">
          <Skeleton className="h-10 w-[280px] rounded-md" />
          <Skeleton className="h-10 w-52 rounded-md" />
        </div>
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="border-t px-5 py-4">
            <Skeleton className="h-9 w-full rounded-sm" />
          </div>
        ))}
      </div>
    </div>
  );
}
