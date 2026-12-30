import { describe, expect, it } from "vitest";
import { ownDay } from "../../../../../shared/activity-counts";
import { HOUR, type UsageHour } from "../../../../../shared/code-usage";
import { busiestHours, countedFrom, depthOf, shelfOf, spanStart, tokensByPart, weeksOf } from "../activity-model";

const now = new Date(2026, 11, 29, 15).getTime();
const used = (daysAgo: number, tokens: number, part?: UsageHour["part"]): UsageHour => ({ hour: Math.floor(now / HOUR) - daysAgo * 24, provider: "spectra", model: "m", input: tokens, cachedInput: 0, output: 0, reasoning: 0, ...(part ? { part } : {}) });

describe("tokens by what they were used in", () => {
  it("keeps the parts in their order, whatever their size, with what wasn't told apart last", () => {
    const { parts, total, bars, starts } = tokensByPart([used(0, 5), used(0, 900, "code"), used(1, 20, "thread"), used(1, 70, "background")], "month", now);
    expect(parts).toEqual(["thread", "code", "background", null]);
    expect(total).toBe(995);
    expect(bars.at(-1)).toEqual([0, 900, 0, 5]);
    expect(bars.at(-2)).toEqual([20, 0, 70, 0]);
    expect(bars).toHaveLength(starts.length);
  });
  it("leaves out what is older than the span", () => {
    expect(tokensByPart([used(8, 50, "thread")], "week", now).total).toBe(0);
    expect(tokensByPart([used(8, 50, "thread")], "month", now).total).toBe(50);
  });
  it("says since when it counts only if that is inside the span", () => {
    expect(countedFrom([], "month", now)).toBeNull();
    expect(countedFrom([used(3, 1), used(1, 1)], "week", now)).toBe(used(3, 1).hour * HOUR);
    expect(countedFrom([used(40, 1)], "month", now)).toBeNull();
  });
  it("begins the span at midnight", () => expect(spanStart("week", now)).toBe(new Date(2026, 11, 23).getTime()));
});

describe("the shelf", () => {
  it("has a spine for each while they fit, the largest kind first", () => {
    expect(shelfOf([{ type: "quiz", count: 2 }, { type: "document", count: 5 }], 96).map(({ key, count, spines }) => [key, count, spines])).toEqual([["document", 5, 5], ["quiz", 2, 2]]);
  });
  it("shares the room out when there are more, and never leaves a kind out", () => {
    const shelf = shelfOf([{ type: "document", count: 960 }, { type: "quiz", count: 1 }], 96);
    expect(shelf.map((part) => part.spines)).toEqual([96, 1]);
  });
  it("tells a visual from a code project", () => {
    expect(shelfOf([{ type: "visual", count: 3 }, { type: "code", count: 1 }], 96).map((part) => part.label)).toEqual(["Visual", "Code project"]);
  });
  it("counts kinds it draws alike as one", () => {
    const shelf = shelfOf([{ type: "document", count: 2 }, { type: "something_new", count: 1 }], 96);
    expect(shelf).toHaveLength(1);
    expect(shelf[0]).toMatchObject({ count: 3, spines: 3 });
  });
});

describe("the calendar", () => {
  const today = ownDay(now);
  it("ends with this week, from Monday, and marks what is still to come", () => {
    const weeks = weeksOf(new Map([[today, 4], [today - 1, 0]]), now, 3);
    expect(weeks).toHaveLength(3);
    // The 29th of December 2026 is a Tuesday.
    expect(weeks[2]!.map((day) => day.hours)).toEqual([0, 4, null, null, null, null, null]);
    expect(weeks[2]!.map((day) => day.ahead)).toEqual([false, false, true, true, true, true, true]);
    expect(weeks[0]![0]!.day).toBe(today - 15);
  });
  it("draws a day here without hours as here", () => expect([null, 0, 1, 3, 6, 9].map(depthOf)).toEqual([0, 1, 1, 2, 3, 4]));
});

describe("the time of day", () => {
  const clock = (at: Record<number, number>) => Array.from({ length: 24 }, (_, hour) => at[hour] ?? 0);
  it("says nothing before there is enough", () => expect(busiestHours(clock({ 16: 5 }))).toBeNull());
  it("finds the three hours together, over midnight too", () => {
    expect(busiestHours(clock({ 9: 6, 16: 5, 17: 5, 18: 4 }))).toEqual({ from: 16, to: 19 });
    expect(busiestHours(clock({ 23: 9, 0: 9, 12: 3 }))).toEqual({ from: 22, to: 1 });
  });
});
