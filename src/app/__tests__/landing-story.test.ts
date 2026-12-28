// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { direct, topOf } from "../landing/work/film/director";
import { CHAPTERS, scrollTo } from "../landing/work/film/script";

/** The front page's story with a clock of its own. */
function play({ less = false } = {}) {
  let now = 1000;
  let next: FrameRequestCallback | null = null;
  vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => ((next = run), 1));
  vi.stubGlobal("cancelAnimationFrame", () => void (next = null));
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
  window.matchMedia = (() => ({ matches: less })) as unknown as typeof window.matchMedia;
  let top = 0;
  const section = document.createElement("section");
  section.getBoundingClientRect = () => ({ top }) as DOMRect;
  const chapters: number[] = [];
  const story = direct(section, { draw: () => undefined, onChapter: (at) => chapters.push(at), onRail: () => undefined });
  return {
    story,
    chapters,
    to(chapter: number) {
      top = -topOf(chapter);
      window.dispatchEvent(new Event("scroll"));
    },
    run(seconds: number) {
      for (let frame = 0; frame < seconds * 60; frame += 1) {
        now += 1000 / 60;
        const step = next;
        next = null;
        step?.(now);
      }
    },
  };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the front page's story", () => {
  it("plays the part the reader is at to its end, without more scrolling", () => {
    const { story, to, run } = play();
    to(1);
    run(30);
    expect(story.p).toBeCloseTo(scrollTo(CHAPTERS[1]!.to), 1);
    story.stop();
  });

  it("gets to any part soon, however far, forward and back", () => {
    const { story, to, run, chapters } = play();
    const last = CHAPTERS.length - 1;
    to(last);
    run(2);
    expect(story.p).toBeGreaterThanOrEqual(scrollTo(CHAPTERS[last]!.from) - 0.1);
    to(1);
    run(3);
    expect(story.p).toBeLessThanOrEqual(scrollTo(CHAPTERS[1]!.to) + 0.1);
    expect(chapters).toEqual([0, last, 1]);
    story.stop();
  });

  it("shows each part finished, and still, to those who asked for less motion", () => {
    const { story, to, run } = play({ less: true });
    to(2);
    run(0.1);
    expect(story.p).toBe(scrollTo(CHAPTERS[2]!.to));
    story.stop();
  });
});
