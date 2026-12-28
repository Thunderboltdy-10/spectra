/*
 * Pages are drawn one at a time, the one being read first. pdf.js draws in
 * slices between frames, so several at once only made each of them, the page
 * being looked at included, arrive last.
 */

type Job = { rank: () => number; run: () => Promise<void> };

export type PageQueue = {
  /** `rank` is asked again each time a turn is free, so what matters now goes first. Returns how to take it out of the line. */
  add: (rank: () => number, run: () => Promise<void>) => () => void;
};

export function createPageQueue(): PageQueue {
  let waiting: Job[] = [];
  let busy = false;
  const next = () => {
    if (busy || !waiting.length) return;
    const job = waiting.reduce((first, each) => (each.rank() < first.rank() ? each : first));
    waiting = waiting.filter((each) => each !== job);
    busy = true;
    void job
      .run()
      .catch(() => undefined)
      .finally(() => {
        busy = false;
        next();
      });
  };
  return {
    add(rank, run) {
      const job = { rank, run };
      waiting.push(job);
      // After the others that ask in the same moment have, so the first turn goes to the right one.
      queueMicrotask(next);
      return () => {
        waiting = waiting.filter((each) => each !== job);
      };
    },
  };
}
