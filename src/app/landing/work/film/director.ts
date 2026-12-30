import { scrollTo, type Chapter } from "./script";
import { stillness } from "./engine";

/*
 * Who plays a scene. The page scrolls as any page does and never waits for one:
 * a scene stands at its beginning until enough of it is in view, then plays by
 * itself, rests on what it was about, goes back and shows it again for as long
 * as it is looked at. Out of view it stops, and goes on from there.
 */

/** Seconds a beat of the story takes. */
const PACE = 0.56;
/** Going back to show it again. */
const REWIND = 0.75;
/** How much of it has to be in view for it to begin, and to go on. */
const BEGINS = 0.42;
const GOES_ON = 0.22;

export type Director = ReturnType<typeof direct>;

export function direct(section: HTMLElement, chapter: Chapter, { draw, onView, breathes = false }: {
  draw: (p: number, now: number) => void;
  /** How much of it is in view, each time it is about half or more, or less. */
  onView?: (share: number) => void;
  /** The top of the page moves for as long as it is looked at, so it is drawn every frame. */
  breathes?: boolean;
}) {
  const still = stillness();
  const { from, to, again, rest = 2.4, pace = 1 } = chapter;
  const start = scrollTo(from);
  const end = scrollTo(to);
  let p = still ? end : start;
  let mode: "run" | "rest" | "back" = "run";
  let raf = 0;
  let timer = 0;
  let last = 0;
  let playing = false;

  const step = (now: number) => {
    raf = 0;
    const dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016);
    last = now;
    if (still) p = end;
    else if (mode === "back") {
      const home = scrollTo(again!);
      p = Math.max(home, p - ((end - home) / REWIND) * dt);
      if (p === home) mode = "run";
    } else if (mode === "run") {
      p = Math.min(end, p + (dt / PACE) * pace);
      if (p === end && again !== undefined) mode = "rest";
    }
    draw(p, now);
    if (still) return;
    if (mode === "rest") {
      timer = window.setTimeout(() => {
        mode = "back";
        last = 0;
        wake();
      }, rest * 1000);
    } else if (breathes || p < end || mode === "back") wake();
  };
  function wake() {
    if (raf || !playing || document.hidden || mode === "rest") return;
    raf = requestAnimationFrame(step);
  }
  const pause = () => {
    cancelAnimationFrame(raf);
    raf = 0;
    last = 0;
  };
  const onHidden = () => (document.hidden ? pause() : wake());
  const observer = new IntersectionObserver(
    (entries) => {
      const share = entries.at(-1)!.intersectionRatio;
      onView?.(share);
      const on = share >= (playing ? GOES_ON : BEGINS);
      if (on === playing) return;
      playing = on;
      if (!on) {
        pause();
        // Resting out of view, it is ready to be shown again.
        if (mode === "rest") window.clearTimeout(timer);
      } else if (mode === "rest") {
        mode = "back";
        wake();
      } else wake();
    },
    { threshold: [0, GOES_ON, BEGINS, 0.5, 0.85] },
  );
  observer.observe(section);
  document.addEventListener("visibilitychange", onHidden);
  return {
    get p() {
      return p;
    },
    get playing() {
      return playing;
    },
    /** The same moment again: something other than the time changed. */
    redraw: () => draw(p, performance.now()),
    stop() {
      pause();
      window.clearTimeout(timer);
      observer.disconnect();
      document.removeEventListener("visibilitychange", onHidden);
    },
  };
}
