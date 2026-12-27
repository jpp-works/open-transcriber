// Request limits per demo visitor, by IP and in memory: this assumes a single instance of the app.
// With more, they would have to move to the database.

export type RateLimiter = {
  /**
   * Counts a request; false if it is past the limit in the window (and then it does not count).
   */
  hit(key: string, now?: number): boolean;
  /** Whether there is still room, without counting (to count only after the request succeeds). */
  allows(key: string, now?: number): boolean;
};

export function createRateLimiter({
  limit,
  windowMs,
}: {
  limit: number;
  windowMs: number;
}): RateLimiter {
  const hits = new Map<string, number[]>();
  return {
    allows(key, now = Date.now()) {
      return (hits.get(key) ?? []).filter((t) => t > now - windowMs).length < limit;
    },
    hit(key, now = Date.now()) {
      const since = now - windowMs;
      const recent = (hits.get(key) ?? []).filter((t) => t > since);
      const allowed = recent.length < limit;
      if (allowed) recent.push(now);
      hits.set(key, recent);
      // So it does not grow forever: from time to time, those without requests in the window are
      // dropped.
      if (hits.size > 10_000) {
        for (const [k, list] of hits) if (!list.some((t) => t > since)) hits.delete(k);
      }
      return allowed;
    },
  };
}

/**
 * The requester's IP as the proxy saw it: X-Real-IP, or the last of X-Forwarded-For (the one the
 * proxy appends). The first one may be written by the requester, and changing it on each request
 * would escape the limits.
 */
export function clientIp(headers: Headers): string {
  const real = headers.get("x-real-ip")?.trim();
  const forwarded = headers.get("x-forwarded-for")?.split(",").at(-1)?.trim();
  return real || forwarded || "unknown";
}

/** Off only in the end-to-end tests, on localhost (like Better Auth's limits). */
const off =
  process.env.AUTH_IP_RATE_LIMIT === "off" &&
  (process.env.BETTER_AUTH_URL ?? "").startsWith("http://localhost");
const unlimited: RateLimiter = { hit: () => true, allows: () => true };

/** 10 visits to /demo (new copies) per hour. */
export const demoEntryLimiter = off
  ? unlimited
  : createRateLimiter({ limit: 10, windowMs: 60 * 60 * 1000 });
/** 60 actions per minute in the demo. */
export const demoActionLimiter = off
  ? unlimited
  : createRateLimiter({ limit: 60, windowMs: 60 * 1000 });

/** Demo requests on the landing page: 5 per hour and per IP. */
export const demoRequestIpLimiter = off
  ? unlimited
  : createRateLimiter({ limit: 5, windowMs: 60 * 60 * 1000 });
/** And 30 per hour in total, so spam from many places does not fill the mailbox. */
export const demoRequestOverallLimiter = off
  ? unlimited
  : createRateLimiter({ limit: 30, windowMs: 60 * 60 * 1000 });
