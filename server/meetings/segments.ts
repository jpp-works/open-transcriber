import type { Prisma } from "@/generated/prisma/client";

// Order of the transcript segments: always by start time. When two people speak at the same time,
// Recall.ai delivers them out of order; ties keep its order. The segment number (position) does not
// change: the AI and the screen use it to point to a segment.
export const SEGMENT_ORDER = [
  { startMs: "asc" },
  { position: "asc" },
] satisfies Prisma.TranscriptSegmentOrderByWithRelationInput[];
