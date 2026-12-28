// Saves in progress. A new screen only reads the data after they finish: otherwise, typing hours
// and switching language straight away showed the old value.

const running = new Set<Promise<unknown>>();

/** Wraps an app action (vite.config.ts does it to every one in server/actions). */
export function track<A extends unknown[], R>(action: (...args: A) => Promise<R>) {
  return (...args: A): Promise<R> => {
    const work = action(...args);
    running.add(work);
    const done = () => void running.delete(work);
    work.then(done, done);
    return work;
  };
}

export async function writesDone() {
  while (running.size > 0) await Promise.allSettled(running);
}
