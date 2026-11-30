"use client";

import { useEffect, type RefObject } from "react";

/*
 * Each open work keeps its place. Switching tabs, or closing a work and
 * opening it again, comes back where the reader was rather than at the top.
 * Every editor scrolls in its own element, so the place is learned from the
 * scroll itself: the element that scrolled, named by its first class, and how
 * far down it was.
 */

type Place = { scroller: string; top: number };

const places = new Map<string, Place>();
const KEPT = 60;
/** How long a place waits for the work to grow tall enough to reach it. */
const WAIT_MS = 4_000;

function keep(key: string, place: Place) {
  places.delete(key);
  places.set(key, place);
  if (places.size > KEPT) places.delete(places.keys().next().value!);
}

export function keptPlace(key: string): Place | undefined {
  return places.get(key);
}

export function useKeptScroll(rootRef: RefObject<HTMLElement | null>, key: string) {
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    let frame = 0;
    // The place is held, not just set once: an editor can lay itself out
    // again after the first paint and drop back to the top.
    let restoring = places.get(key) ?? null;
    const startedAt = performance.now();

    const target = () => {
      if (!restoring) return null;
      const found = root.getElementsByClassName(restoring.scroller)[0];
      return found instanceof HTMLElement ? found : null;
    };
    const tryRestore = () => {
      if (!restoring) return;
      if (performance.now() - startedAt > WAIT_MS) {
        restoring = null;
        return;
      }
      const box = target();
      if (!box || Math.abs(box.scrollTop - restoring.top) < 2) return;
      if (box.scrollHeight - box.clientHeight >= restoring.top - 1) box.scrollTop = restoring.top;
    };
    // The reader moving first wins over a place still being waited for.
    const letGo = () => {
      restoring = null;
    };

    const onScroll = (event: Event) => {
      const box = event.target;
      if (!(box instanceof HTMLElement) || restoring) return;
      const scroller = box.classList[0];
      if (!scroller) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => keep(key, { scroller, top: box.scrollTop }));
    };

    tryRestore();
    const observer = restoring ? new ResizeObserver(tryRestore) : null;
    if (observer) {
      observer.observe(root);
      const box = target();
      if (box) observer.observe(box);
      const content = box?.firstElementChild;
      if (content) observer.observe(content);
    }
    const retry = restoring ? window.setInterval(() => (restoring ? tryRestore() : window.clearInterval(retry)), 150) : 0;
    root.addEventListener("scroll", onScroll, { capture: true, passive: true });
    root.addEventListener("wheel", letGo, { passive: true });
    root.addEventListener("touchmove", letGo, { passive: true });
    root.addEventListener("pointerdown", letGo, { passive: true });
    root.addEventListener("keydown", letGo);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      window.clearInterval(retry);
      root.removeEventListener("scroll", onScroll, { capture: true });
      root.removeEventListener("wheel", letGo);
      root.removeEventListener("touchmove", letGo);
      root.removeEventListener("pointerdown", letGo);
      root.removeEventListener("keydown", letGo);
    };
  }, [key, rootRef]);
}
