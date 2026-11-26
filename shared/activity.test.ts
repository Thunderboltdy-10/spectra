import { describe, expect, it } from "vitest";
import {
  ACTIVITY_DAYS,
  activityDay,
  activityHabit,
  activityOn,
  areaBit,
  beatActivity,
  dayMinutes,
  packDay,
  sumActivity,
  summariseActivity,
  usedArea,
} from "./activity";

const DAY = 86_400_000;
const at = 20_000 * DAY + 10 * 3_600_000;

describe("activity", () => {
  it("counts time here, not the time away between visits", () => {
    let row = beatActivity(null, areaBit("home"), at);
    row = beatActivity(row, areaBit("ask"), at + 5 * 60_000);
    row = beatActivity(row, 0, at + 60 * 60_000);
    expect(dayMinutes(row.days[0]!)).toBe(7);
    expect(usedArea(row.days[0]!, "home")).toBe(true);
    expect(usedArea(row.days[0]!, "ask")).toBe(true);
    expect(usedArea(row.days[0]!, "quiz")).toBe(false);
  });

  it("keeps quiet days between visits and only eight weeks of them", () => {
    let row = beatActivity(null, 0, at);
    row = beatActivity(row, 0, at + 3 * DAY);
    expect(row.days.slice(0, 4).map(dayMinutes)).toEqual([1, 0, 0, 1]);
    row = beatActivity(row, 0, at + 400 * DAY);
    expect(row.days).toHaveLength(ACTIVITY_DAYS);
    expect(row.days.filter(Boolean)).toHaveLength(1);
  });

  it("ignores areas it does not know", () => {
    expect(usedArea(beatActivity(null, Number.NaN, at).days[0]!, "ask")).toBe(false);
    expect(beatActivity(null, 1e12, at).days[0]).toBeLessThan(2 ** 31);
  });

  it("reads habits from the last days", () => {
    const day = (on: number[]) => Array.from({ length: ACTIVITY_DAYS }, (_, index) => (on.includes(index) ? packDay(1, 0) : 0));
    expect(activityHabit(null)).toBe("never");
    expect(activityHabit(day([0, 1, 2, 3]))).toBe("most");
    expect(activityHabit(day([6]))).toBe("some");
    expect(activityHabit(day([9]))).toBe("slipping");
    expect(activityHabit(day([40]))).toBe("gone");
    expect(activityHabit(day([]))).toBe("gone");
  });

  it("summarises a school and adds schools together", () => {
    const regular = { seenAt: at, day: activityDay(at), days: [packDay(20, areaBit("ask")), 0, 0, 0, 0, 0, 0, packDay(5, 0)] };
    const away = { seenAt: at - 10 * DAY, day: activityDay(at) - 10, days: [packDay(4, areaBit("quiz"))] };
    const school = summariseActivity(
      [
        { role: "student", joinedAt: at - DAY, row: regular },
        { role: "teacher", joinedAt: 0, row: away },
        { role: "student", joinedAt: 0, row: null },
      ],
      2,
      at,
    );
    expect(school).toMatchObject({ members: 3, now: 1, joinedThisWeek: 1, invited: 2, habits: { some: 1, slipping: 1, never: 1 } });
    expect(school.people.at(-1)).toBe(1);
    expect(school.minutes.at(-1)).toBe(20);
    expect(school.asked.at(-1)).toBe(1);
    expect(school.areas[0]).toBe(1);
    expect(school.weeks.at(-1)).toEqual({ people: 1, back: 1 });
    expect(school.weeks.at(-2)).toEqual({ people: 2, back: 0 });
    expect(sumActivity([school, school])).toMatchObject({ members: 6, now: 2, invited: 4, lastSeenAt: at });
    expect(activityOn(away, activityDay(at))[10]).toBe(packDay(4, areaBit("quiz")));
  });
});
