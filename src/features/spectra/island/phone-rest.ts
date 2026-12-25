"use client";

import { useEffect, useSyncExternalStore } from "react";
import { usePhone, useScene } from "../shell/phone";

/*
 * On a phone the island rests as Spectra's icon in the bar at the foot of the
 * screen, which a press opens. A page showing the island off — Setup's
 * island step — keeps it up while it is on screen.
 */
let showcases = 0;
const listeners = new Set<() => void>();
function subscribeShowcase(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Whether the island rests hidden here: a phone, with nothing showing it off and no thread to reply in. */
export function useIslandRestsHidden() {
  const phone = usePhone();
  const scene = useScene();
  const showcased = useSyncExternalStore(subscribeShowcase, () => showcases > 0, () => false);
  return phone && scene !== "thread" && !showcased;
}

/** Keeps the island up while the calling component is mounted. */
export function useIslandShowcase() {
  useEffect(() => {
    showcases += 1;
    for (const listener of listeners) listener();
    return () => {
      showcases -= 1;
      for (const listener of listeners) listener();
    };
  }, []);
}
