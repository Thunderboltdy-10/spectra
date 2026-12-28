"use client";

import { presentAppControl } from "../collaboration/app-choreography-host";
import { getSpectraMotionSnapshot } from "../motion/motion-level";

const TRAVEL_MS = 560;

/** Spectra's own cursor, showing something on the real app during Setup (08). It throws an AbortError once it is told to stop. */
export function demoHand(signal: AbortSignal) {
  const motion = getSpectraMotionSnapshot();
  const quick = motion.reduced || motion.disabled;
  let release: (() => void) | null = null;

  const wait = async (ms: number) => {
    await new Promise<void>((resolve) => {
      const timer = window.setTimeout(done, ms);
      function done() {
        window.clearTimeout(timer);
        signal.removeEventListener("abort", done);
        resolve();
      }
      signal.addEventListener("abort", done);
    });
    if (signal.aborted) throw new DOMException("Left", "AbortError");
  };
  const until = async <T,>(look: () => T | null | undefined | false, ms = 12_000): Promise<T | null> => {
    const end = Date.now() + ms;
    for (;;) {
      const found = look();
      if (found) return found;
      if (Date.now() > end) return null;
      await wait(80);
    }
  };
  const seen = (selector: string) => {
    const element = document.querySelector<HTMLElement>(selector);
    return element && element.getBoundingClientRect().width > 1 ? element : null;
  };
  /** The cursor goes there and stays until it is sent on. */
  const point = async (element: HTMLElement | null) => {
    if (!element) return null;
    const before = release;
    release = presentAppControl("spectra", `demo:${Math.random()}`, element);
    before?.();
    await wait(quick ? 120 : TRAVEL_MS);
    return element;
  };
  const lift = () => {
    release?.();
    release = null;
  };
  const press = (element: HTMLElement) => {
    element.animate?.([{ scale: "1" }, { scale: "0.92" }, { scale: "1" }], { duration: 220, easing: "ease-out" });
    element.click();
  };
  return { quick, wait, until, seen, point, lift, press };
}

/** Told to stop is how most of them end; anything else is a fault. */
export const stopped = (error: unknown) => error instanceof DOMException && error.name === "AbortError";
