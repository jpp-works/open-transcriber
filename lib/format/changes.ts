import type { VersionChange } from "@/server/meetings/versions";

// "Changed 1 decision, added a note": what changed in a summary version, from the stored codes
// (messages, SummaryChanges section).

type Translate = (key: string, values?: Record<string, number>) => string;

export function describeChanges(changes: readonly VersionChange[], t: Translate): string {
  const text = changes
    .map((change) =>
      "count" in change
        ? t(change.code, { count: change.count })
        : "number" in change
          ? t(change.code, { number: change.number })
          : t(change.code),
    )
    .join(", ");
  return text.charAt(0).toLocaleUpperCase() + text.slice(1);
}
