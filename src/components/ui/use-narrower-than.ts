"use client";

import { useLayoutEffect, useState, type RefObject } from "react";

/**
 * Whether an element is narrower than `px`, kept true as it changes. For what
 * is drawn differently with little room; what only looks different asks its
 * container in the stylesheet.
 */
export function useNarrowerThan(ref: RefObject<HTMLElement | null>, px: number) {
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const { width } = element.getBoundingClientRect();
      if (width > 0) setNarrow(width < px);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [px, ref]);
  return narrow;
}
