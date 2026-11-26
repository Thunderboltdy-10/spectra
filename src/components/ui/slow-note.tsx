"use client";

import { useEffect, useState } from "react";

/** Under this, a skeleton says enough by itself. */
const SLOW_MS = 1_800;

/** Whether something has been on its way long enough to say what it waits for. */
export function useSlow(after = SLOW_MS) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), after);
    return () => window.clearTimeout(timer);
  }, [after]);
  return slow;
}

/**
 * What a skeleton is waiting for, in a few plain words under it, once it has
 * taken longer than usual. Sits at the foot of a `relative` parent.
 */
export function SlowNote({ note, now = false }: { note?: string; /** Something only another app can give: said at once. */ now?: boolean }) {
  const slow = useSlow();
  if (!note || !(slow || now)) return null;
  return <span className="skeleton-note">{note}</span>;
}
