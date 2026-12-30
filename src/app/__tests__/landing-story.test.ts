// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { direct } from "../landing/work/film/director";
import { CHAPTERS, scrollTo, type Chapter } from "../landing/work/film/script";

/** One scene of the front page, with a clock and a window of its own. */
function play(id: string, { less = false } = {}) {
  let now = 1000;
  let next: FrameRequestCallback | null = null;
  let view: (share: number) => void = () => undefined;
  vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => ((next = run), 1));
  vi.stubGlobal("cancelAnimationFrame", () => void (next = null));
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(tell: (entries: { intersectionRatio: number }[]) => void) {
        view = (share) => tell([{ intersectionRatio: share }]);
      }
      observe() {}
      disconnect() {}
    },
  );
  window.matchMedia = (() => ({ matches: less })) as unknown as typeof window.matchMedia;
  const chapter: Chapter = CHAPTERS.find((each) => each.id === id)!;
  const seen: number[] = [];
  const scene = direct(document.createElement("section"), chapter, { draw: (p) => seen.push(p) });
  return {
    scene,
    seen,
    start: scrollTo(chapter.from),
    end: scrollTo(chapter.to),
    /** How much of it is in the window. */
    show: (share: number) => view(share),
    run(seconds: number) {
      for (let frame = 0; frame < seconds * 60; frame += 1) {
        now += 1000 / 60;
        const step = next;
        next = null;
        step?.(now);
        vi.advanceTimersByTime(1000 / 60);
      }
    },
  };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a scene of the front page", () => {
  it("waits at its beginning until it is in view, then plays by itself", () => {
    const { scene, show, run, start, end } = play("week");
    show(0.2);
    run(3);
    expect(scene.p).toBe(start);
    show(0.6);
    run(2);
    expect(scene.p).toBe(end);
    scene.stop();
  });

  it("goes round for as long as it is looked at", () => {
    const { scene, seen, show, run, start, end } = play("week");
    show(1);
    run(20);
    const rounds = seen.filter((p, index) => p === end && seen[index - 1] !== end).length;
    expect(rounds).toBeGreaterThan(2);
    expect(Math.min(...seen)).toBeGreaterThanOrEqual(start);
    scene.stop();
  });

  it("stops out of view and goes on from there", () => {
    const { scene, seen, show, run, end } = play("ask");
    show(1);
    run(0.5);
    show(0.1);
    const at = scene.p;
    run(5);
    expect(scene.p).toBe(at);
    const before = seen.length;
    show(1);
    run(6);
    expect(seen[before]).toBeGreaterThanOrEqual(at);
    expect(Math.max(...seen)).toBe(end);
    scene.stop();
  });

  it("stays on what it came to at the end, and does not take it back", () => {
    const { scene, seen, show, run, end } = play("done");
    show(1);
    run(40);
    expect(scene.p).toBe(end);
    const drawn = seen.length;
    show(0);
    show(1);
    run(10);
    expect(scene.p).toBe(end);
    expect(seen.length - drawn).toBeLessThan(3);
    scene.stop();
  });

  it("is finished, and still, for those who asked for less motion", () => {
    const { scene, show, run, end } = play("together", { less: true });
    expect(scene.p).toBe(end);
    show(1);
    run(10);
    expect(scene.p).toBe(end);
    scene.stop();
  });

  it("goes round unless it comes to something that stays", () => {
    expect(CHAPTERS.filter(({ again }) => again === undefined).map(({ id }) => id)).toEqual(["done"]);
  });
});
