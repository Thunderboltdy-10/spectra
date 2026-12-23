import { useEffect, useState } from "react";

/** One that cannot be read must not keep the others waiting. */
const PATIENCE_MS = 6_000;

/** Whether the tiles of a tab can be laid out: all of them have arrived, or did once, or waited long enough. */
export function useTilesReady(tabId: string | null, asked: number, arrived: number) {
  const [readyFor, setReadyFor] = useState<string | null>(null);
  const all = asked > 0 && arrived >= asked;
  const ready = all || (readyFor === tabId && arrived > 0);
  useEffect(() => {
    if (all) {
      setReadyFor(tabId);
      return;
    }
    const timer = setTimeout(() => setReadyFor(tabId), PATIENCE_MS);
    return () => clearTimeout(timer);
  }, [all, tabId]);
  return ready;
}
