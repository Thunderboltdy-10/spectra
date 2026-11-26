"use client";

import { useEffect, useRef, useState, type MouseEvent, type MouseEventHandler } from "react";

/** Quicker than this reads as instant: no sign of work is worth showing. */
const SHOW_AFTER_MS = 160;

/**
 * A press that takes a while says so: when the handler returns a promise, the
 * control holds `aria-busy` (light passes over it, spectra-field.css) until
 * that settles, and a second press is ignored meanwhile.
 */
export function usePress(handler: MouseEventHandler<HTMLButtonElement> | undefined) {
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  if (!handler) return { onClick: undefined, busy: false };
  const onClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (working.current) return;
    const result: unknown = handler(event);
    if (!result || typeof (result as Promise<unknown>).then !== "function") return;
    working.current = true;
    const timer = setTimeout(() => mounted.current && setBusy(true), SHOW_AFTER_MS);
    const settle = () => {
      working.current = false;
      clearTimeout(timer);
      if (mounted.current) setBusy(false);
    };
    (result as Promise<unknown>).then(settle, (error: unknown) => {
      settle();
      throw error;
    });
  };
  return { onClick, busy };
}
