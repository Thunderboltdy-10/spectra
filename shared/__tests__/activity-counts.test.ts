import { describe, expect, it } from "vitest";
import { countedSince, ownDay, summariseCounts, withCount, type DayCounts } from "../activity-counts";

/* Days on the person's own clock, whatever clock the tests run on. */
const at = (day: number, hour = 12) => new Date(2026, 11, day, hour).getTime();
const seen = (days: readonly DayCounts[], when: number) => withCount(days, new Date(when).toISOString().slice(0, 10), { hour: new Date(when).getUTCHours() });

describe("counts of a day", () => {
  it("counts each kind apart and keeps the days in order", () => {
    let days = withCount([], "2026-12-29", { made: "document" });
    days = withCount(days, "2026-12-28", { helper: true });
    days = withCount(days, "2026-12-29", { made: "document" });
    days = withCount(days, "2026-12-29", { made: "quiz" });
    expect(days).toEqual([
      { day: "2026-12-28", hours: 0, helpers: 1 },
      { day: "2026-12-29", hours: 0, made: [{ type: "document", count: 2 }, { type: "quiz", count: 1 }] },
    ]);
  });

  it("counts an hour once, however often they are there in it", () => {
    const days = seen(seen(seen([], at(3, 9)), at(3, 9)), at(3, 10));
    const { days: here, clock } = summariseCounts(days, at(3, 11));
    expect(here.get(ownDay(at(3)))).toBe(2);
    expect(clock[9]).toBe(1);
    expect(clock[10]).toBe(1);
  });
});

describe("runs of days", () => {
  const on = (...list: number[]) => list.reduce((days, day) => seen(days, at(day)), [] as DayCounts[]);
  it("finds the longest one, and the one that goes on", () => {
    const summary = summariseCounts(on(1, 2, 3, 4, 8, 9), at(9, 20));
    expect(summary).toMatchObject({ longest: 4, current: 2 });
  });
  it("still goes on the morning after, and not the day after that", () => {
    expect(summariseCounts(on(8, 9), at(10, 8)).current).toBe(2);
    expect(summariseCounts(on(8, 9), at(11, 8)).current).toBe(0);
  });
  it("takes a day known only as here", () => {
    const days = withCount(on(9), "2026-12-08", { here: true });
    expect(summariseCounts(days, at(9, 20)).longest).toBe(2);
  });
  it("is nothing for someone new", () => {
    expect(summariseCounts([], at(9))).toMatchObject({ longest: 0, current: 0, made: [] });
  });
});

it("adds up what was made and the helpers since a day", () => {
  const days: DayCounts[] = [
    { day: "2026-12-01", hours: 0, made: [{ type: "quiz", count: 4 }], helpers: 1 },
    { day: "2026-12-20", hours: 0, made: [{ type: "quiz", count: 1 }, { type: "document", count: 2 }], helpers: 3 },
  ];
  expect(countedSince(days, Date.UTC(2026, 11, 10, 15))).toEqual({ made: 3, helpers: 3 });
});
