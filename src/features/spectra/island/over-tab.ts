import { useLayoutEffect, useState } from "react";

/** How far a card's middle is moved from the stage's to stand over its tab, without leaving the stage's gutter. */
export function overTab(tab: { x: number; width: number }, card: number, stage: { centre: number; half: number }) {
  const limit = Math.max(0, stage.half - Math.min(card / 2, stage.half - 16) - 16);
  return Math.max(-limit, Math.min(limit, tab.x + tab.width / 2 - stage.centre));
}

/**
 * Keeps a card over its tab. Tabs change places as threads start and finish and
 * glide there, so it is measured again whenever `moved` says so, and once more
 * when the tab has come to rest. 0 where the tab isn't on the rail.
 */
export function useOverTab({ up, tab, card, stage, moved }: { up: boolean; tab: () => HTMLElement | null | undefined; card: () => HTMLElement | null; stage: () => { centre: number; half: number }; moved: string }) {
  const [offset, setOffset] = useState(0);
  useLayoutEffect(() => {
    if (!up) return;
    let live = true;
    const measure = () => {
      const box = tab()?.getBoundingClientRect();
      if (live) setOffset(box?.width ? Math.round(overTab(box, card()?.offsetWidth ?? 0, stage())) : 0);
    };
    measure();
    const element = tab();
    const gliding = typeof element?.getAnimations === "function" ? element.getAnimations() : [];
    void Promise.allSettled(gliding.map((animation) => animation.finished)).then(measure);
    window.addEventListener("resize", measure);
    return () => {
      live = false;
      window.removeEventListener("resize", measure);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the measures read what is there; `moved` says when.
  }, [up, moved]);
  return offset;
}
