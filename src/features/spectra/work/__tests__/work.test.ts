import { afterEach, describe, expect, it, vi } from "vitest";
import { dueWords } from "../continue-card";
import { revealPlace } from "../place";

describe("when work is due", () => {
  const now = new Date(2026, 11, 21, 23, 30);
  it("says the day in words and marks the last week", () => {
    expect(dueWords("2026-12-21", undefined, now)).toMatchObject({ words: "Due today", soon: true });
    expect(dueWords("2026-12-22", undefined, now)).toMatchObject({ words: "Due tomorrow", soon: true });
    expect(dueWords("2026-12-30", undefined, now)).toMatchObject({ words: "Due Wednesday 30 December", soon: false });
    expect(dueWords("2026-12-19", undefined, now)).toMatchObject({ words: "Was due 19 December", soon: true });
    expect(dueWords("soon", undefined, now)).toBeNull();
  });
  it("says the time when it has one, and knows it is past that same day", () => {
    expect(dueWords("2026-12-22", "16:00", now)?.words).toMatch(/^Due tomorrow.*16:00/);
    expect(dueWords("2026-12-21", "16:00", now)?.words).toMatch(/^Was due/);
  });
});

describe("opening at a passage", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const page = (tops: () => number) => {
    vi.useFakeTimers();
    const target = new EventTarget();
    const scrollIntoView = vi.fn();
    vi.stubGlobal("window", target);
    vi.stubGlobal("document", { querySelectorAll: () => [{ dataset: { blockId: "b" }, scrollIntoView, getBoundingClientRect: () => ({ top: tops() }) }] });
    return { target, scrollIntoView };
  };

  it("stops once the page has settled", () => {
    const { scrollIntoView } = page(() => 100);
    revealPlace("b");
    vi.advanceTimersByTime(60_000);
    expect(scrollIntoView).toHaveBeenCalledTimes(6);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("gives up after ten seconds on a page that never settles", () => {
    let top = 0;
    const { scrollIntoView } = page(() => (top += 50));
    revealPlace("b");
    vi.advanceTimersByTime(60_000);
    expect(scrollIntoView).toHaveBeenCalledTimes(40);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("lets go as soon as the person scrolls", () => {
    let top = 0;
    const { target, scrollIntoView } = page(() => (top += 50));
    revealPlace("b");
    target.dispatchEvent(new Event("wheel"));
    vi.advanceTimersByTime(60_000);
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
  });
});
