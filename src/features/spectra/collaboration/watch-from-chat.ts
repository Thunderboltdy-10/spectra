import { useEffect, useRef } from "react";

/** How long someone's hands must be off the page before a change made from the chat may bring it into view. */
export const HANDS_OFF_MS = 4_000;

/**
 * Whether the AI's place may be shown to someone who asked for the change in
 * the chat beside Spectra. They are looking at the panel to see it happen, and
 * never pressed Follow; but once they scroll, press or type here, the view is theirs.
 */
export function useHandsOff(enabled: boolean) {
  const touchedAt = useRef(0);
  useEffect(() => {
    if (!enabled) return;
    const touch = () => {
      touchedAt.current = Date.now();
    };
    const options = { capture: true, passive: true } as const;
    const kinds = ["pointerdown", "wheel", "keydown", "touchmove"] as const;
    for (const kind of kinds) window.addEventListener(kind, touch, options);
    return () => {
      for (const kind of kinds) window.removeEventListener(kind, touch, options);
    };
  }, [enabled]);
  return () => enabled && Date.now() - touchedAt.current >= HANDS_OFF_MS;
}
