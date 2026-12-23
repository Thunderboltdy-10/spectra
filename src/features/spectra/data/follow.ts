/** How long to wait before the next look: quick at first, then longer the longer it has gone on. */
export function followWait(elapsed: number, { every, quickFor = 2 * 60_000, longest = 30_000 }: { every: number; quickFor?: number; longest?: number }) {
  if (elapsed < quickFor) return every;
  return Math.min(longest, every * 2 ** Math.ceil((elapsed - quickFor) / quickFor));
}

/**
 * Looks again and again at something still going, until stopped. Only while
 * the page is seen (coming back looks at once), and less often the longer it
 * lasts, so work that never ends is not asked about for ever. Returns the way
 * to stop.
 */
export function follow(look: () => Promise<unknown>, pace: { every: number; quickFor?: number; longest?: number }): () => void {
  const started = Date.now();
  let stopped = false;
  let looking = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const next = () => {
    clearTimeout(timer);
    if (!stopped && document.visibilityState === "visible") timer = setTimeout(run, followWait(Date.now() - started, pace));
  };
  const run = () => {
    if (stopped || looking) return;
    looking = true;
    void look().catch(() => undefined).finally(() => {
      looking = false;
      next();
    });
  };
  const seen = () => {
    if (document.visibilityState === "visible") {
      clearTimeout(timer);
      run();
    } else clearTimeout(timer);
  };
  document.addEventListener("visibilitychange", seen);
  next();
  return () => {
    stopped = true;
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", seen);
  };
}
