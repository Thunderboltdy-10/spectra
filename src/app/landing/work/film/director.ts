import { CHAPTERS, scrollTo, OPENS } from "./script";
import { clamp, stillness } from "./engine";

/*
 * Who turns the pages. The scroll says which part of the story the reader is
 * at, and that part plays itself: it runs from its beginning, rests on what it
 * was about, goes back a little and shows it again for as long as they stay.
 * Going on to the next part hurries what is left of this one, so nothing is
 * ever waited for and nothing jumps.
 */

/** Seconds a beat of the story takes. */
const PACE = 0.56;
/** Getting from one part to the next takes no longer than this, however far. */
const HURRY = 0.42;
/** Further than this many beats, the story is set down near where it is going. */
const FAR = 7;
/** Going back to show a part again. */
const REWIND = 0.75;
/** How much of a window each part takes to scroll past. */
export const STEP = 0.82;
/** The first scroll already begins the story. */
const FIRST = 0.12;

export const SHOT_HEIGHT = `${((CHAPTERS.length - 1) * STEP + 1) * 100}vh`;
/** How far down the page a part is, in pixels from the top of the shot. */
export const topOf = (chapter: number) => chapter * STEP * window.innerHeight;

export type Director = ReturnType<typeof direct>;

export function direct(section: HTMLElement, { draw, onChapter, onRail }: { draw: (p: number, now: number) => void; onChapter: (index: number) => void; onRail: (at: number) => void }) {
  const still = stillness();
  let p = 0;
  let chapter = -1;
  let mode: "run" | "rest" | "back" = "run";
  let restUntil = 0;
  let raf = 0;
  let timer = 0;
  let last = 0;
  let seen = true;
  /** The front page breathes while it is looked at, so it is drawn every frame. */
  let breathing = true;

  const read = () => {
    const scrolled = -section.getBoundingClientRect().top / window.innerHeight / STEP;
    onRail(clamp(scrolled, 0, CHAPTERS.length - 1));
    const at = scrolled < FIRST ? 0 : clamp(Math.round(scrolled), 1, CHAPTERS.length - 1);
    if (at === chapter) return;
    const first = chapter < 0;
    const on = at > chapter;
    chapter = at;
    mode = "run";
    const { from, to } = CHAPTERS[at]!;
    // The page may open part way down, or a link may go far.
    if (still) p = scrollTo(to);
    else if (first) p = scrollTo(at ? from : OPENS);
    else if (on && scrollTo(from) - p > FAR) p = scrollTo(from) - 1.6;
    else if (!on && p - scrollTo(to) > FAR) p = scrollTo(to) + 1.6;
    onChapter(at);
  };

  const step = (now: number) => {
    raf = 0;
    const dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016);
    last = now;
    const { from, to, again, rest = 2.4, pace = 1 } = CHAPTERS[chapter]!;
    const start = scrollTo(from);
    const end = scrollTo(to);
    const beat = dt / PACE;
    if (still) p = end;
    else if (mode === "rest") {
      if (now >= restUntil) mode = "back";
    } else if (mode === "back") {
      const home = scrollTo(again!);
      p = Math.max(home, p - ((end - home) / REWIND) * dt);
      if (p === home) mode = "run";
    } else if (p > end + 0.001) {
      // Back from a later part: this one is already done.
      p = Math.max(end, p - Math.max(beat, ((p - end) / HURRY) * dt * 2.2));
    } else if (p < start) p = Math.min(start + 0.02, p + Math.max(beat * 1.6, ((start - p) / HURRY) * dt * 2.2));
    else p = Math.min(end, p + beat * pace);
    if (mode === "run" && Math.abs(p - end) < 0.001 && again !== undefined && !still) {
      mode = "rest";
      restUntil = now + rest * 1000;
    }
    draw(p, now);
    const moving = breathing && !still && chapter === 0;
    if (!seen || document.hidden) return void (last = 0);
    if (moving || (mode !== "rest" && Math.abs(p - end) >= 0.001)) return wake();
    last = 0;
    if (mode === "rest") {
      window.clearTimeout(timer);
      timer = window.setTimeout(wake, Math.max(0, restUntil - now));
    }
  };
  function wake() {
    if (!raf && seen && !document.hidden) raf = requestAnimationFrame(step);
  }
  const onScroll = () => {
    const was = chapter;
    read();
    if (chapter !== was) wake();
  };
  const observer = new IntersectionObserver(([entry]) => {
    seen = Boolean(entry?.isIntersecting);
    wake();
  });
  observer.observe(section);
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", onScroll);
  document.addEventListener("visibilitychange", wake);
  read();
  wake();
  return {
    get p() {
      return p;
    },
    get chapter() {
      return Math.max(0, chapter);
    },
    wake,
    /** The same moment again: something other than the time changed. */
    redraw: () => draw(p, performance.now()),
    breathe(on: boolean) {
      breathing = on;
      wake();
    },
    stop() {
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
      observer.disconnect();
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      document.removeEventListener("visibilitychange", wake);
    },
  };
}
