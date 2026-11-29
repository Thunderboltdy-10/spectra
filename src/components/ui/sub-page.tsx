"use client";

import { useLayoutEffect, useRef, type HTMLAttributes, type ReactNode, type RefObject } from "react";
import { cn } from "@/lib/utils";

/*
 * The kit's sub-page (01-map.md, "Moving around without getting lost";
 * MOTION.md, "Pages and sub-pages"): the content under a page's header and
 * tabs. The header and tabs stay still; only this changes, sliding in from
 * the right when going deeper or to a later tab, and from the left when going
 * back. Pages give each sub-page or folder an id and an order (its tab's
 * place, or its depth); they write no motion of their own.
 */

type Seen = { id: string; order: number };

/** The last sub-page shown in each group (a page's tabs, the Library's folders). */
const lastShown = new Map<string, Seen>();

export type SubPageDirection = "deeper" | "back" | "none";

/** Which way a move from `from` to `to` goes. Exported for tests. */
export function slideDirection(from: Seen | undefined, to: Seen): SubPageDirection {
  if (!from || from.id === to.id) return "none";
  return to.order >= from.order ? "deeper" : "back";
}

/**
 * Slides `ref`'s element in whenever `id` changes, the way a sub-page does,
 * for a surface that keeps one element across its folders (the Library's list).
 */
export function useSubPageSlide(ref: RefObject<HTMLElement | null>, group: string, id: string, order: number) {
  useLayoutEffect(() => {
    const element = ref.current;
    const direction = slideDirection(lastShown.get(group), { id, order });
    lastShown.set(group, { id, order });
    if (!element || direction === "none") return;
    element.classList.add("spectra-sub-page");
    element.dataset.slide = direction;
    // Rows inside animate too; only this element's own slide ends it.
    const done = (event: AnimationEvent) => {
      if (event.target !== element) return;
      delete element.dataset.slide;
      element.removeEventListener("animationend", done);
    };
    element.addEventListener("animationend", done);
    return () => element.removeEventListener("animationend", done);
  }, [ref, group, id, order]);
}

export function SubPage({
  group,
  id,
  order,
  className,
  children,
  ...rest
}: {
  /** Which set of sub-pages this belongs to, so two pages never compare orders. */
  group: string;
  /** This sub-page or folder. A new id slides in. */
  id: string;
  /** Its tab's place among the page's tabs, or its depth below the page. */
  order: number;
  className?: string;
  children: ReactNode;
} & Omit<HTMLAttributes<HTMLDivElement>, "children" | "className" | "id">) {
  const ref = useRef<HTMLDivElement>(null);
  useSubPageSlide(ref, group, id, order);
  return (
    <div ref={ref} key={id} className={cn("spectra-sub-page", className)} data-sub-page={id} {...rest}>
      {children}
    </div>
  );
}
