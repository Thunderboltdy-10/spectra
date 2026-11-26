"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { spectraBus } from "../events";

/** The thread open in the Side, which the island replies to until the user lets go of it for a new one. */
export function useSideThread() {
  const side = useSyncExternalStore(
    (listener) => spectraBus.subscribe("side.thread", listener),
    () => spectraBus.getQuery("side.thread") ?? null,
    () => null,
  );
  const [letGo, setLetGo] = useState<string | null>(null);
  const threadId = side?.threadId ?? null;
  // Closed, or changed for another: opened again later, it is replied to again.
  useEffect(() => setLetGo((current) => (current === threadId ? current : null)), [threadId]);
  return { thread: side && side.threadId !== letGo ? side : null, letGo: () => setLetGo(threadId) };
}
