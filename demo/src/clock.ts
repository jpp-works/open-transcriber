// The demo's day is always 3 December 2026 (decided on 23 Dec 2026): the sample data is from 2026
// and, with the real date, it would be empty in January. The whole clock is changed so that
// everything agrees (entries, "há 2 horas", calendar).
export const DEMO_START = "2026-12-03T10:00:00.000Z";
/** A page left open all day never moves on to the next day. */
const DEMO_END = "2026-12-03T23:59:00.000Z";

export function setDemoClock() {
  const RealDate = Date;
  const opened = RealDate.now();
  const start = RealDate.parse(DEMO_START);
  const end = RealDate.parse(DEMO_END);
  const now = () => Math.min(start + RealDate.now() - opened, end);
  globalThis.Date = class extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(now());
      else super(...(args as [number]));
    }
    static now = now;
  } as DateConstructor;
}
