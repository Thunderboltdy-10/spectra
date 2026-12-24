import { describe, expect, it } from "vitest";
import { countedSchoolDays, cycleDayOn, cycleWeekLabel, expandLessons, packSchoolDays, unpackSchoolDays } from "./school-days";

// 2026-08-31 is a Monday. A two-week cycle with Monday 12 October off, as ManageBac's calendar gives it.
const weekdays = (from: string, to: string) => {
  const dates: string[] = [];
  for (let at = Date.parse(from); at <= Date.parse(to); at += 86_400_000) if (![0, 6].includes(new Date(at).getUTCDay())) dates.push(new Date(at).toISOString().slice(0, 10));
  return dates;
};
const days = weekdays("2026-08-31", "2026-12-18")
  .map((date, index) => ({ date, cycleDay: (index % 10) + 1 }))
  .filter((day) => day.date !== "2026-10-12");

describe("a school year's days", () => {
  it("come back as they were packed, holidays and weekends left out", () => {
    const packed = packSchoolDays("2026-08-01", days);
    expect(packed.slice(0, 31)).toEqual([...Array(30).fill(0), 1]);
    expect(unpackSchoolDays("2026-08-01", packed)).toEqual(days);
    expect(cycleDayOn(unpackSchoolDays("2026-08-01", packed), "2026-10-12")).toBeUndefined();
    expect(cycleDayOn(unpackSchoolDays("2026-08-01", packed), "2026-10-13")).toBe(2);
  });

  it("leave out dates before the year, far past it, or without a cycle day", () => {
    expect(packSchoolDays("2026-08-01", [{ date: "2026-07-31", cycleDay: 1 }, { date: "2029-01-01", cycleDay: 1 }, { date: "2026-08-03", cycleDay: 0 }, { date: "nonsense", cycleDay: 1 }])).toEqual([]);
  });

  it("are counted from the first Monday when ManageBac's calendar isn't known", () => {
    const counted = countedSchoolDays({ yearStartsOn: "2026-08-01", yearEndsOn: "2027-07-31", cycleLength: 10 });
    expect(counted[0]).toEqual({ date: "2026-08-03", cycleDay: 1 });
    expect(cycleDayOn(counted, "2026-08-10")).toBe(6);
    expect(cycleDayOn(counted, "2026-08-08")).toBeUndefined();
    expect(counted.at(-1)!.date).toBe("2027-07-30");
  });

  it("names the week only where the cycle is whole weeks", () => {
    expect(cycleWeekLabel(7, 10)).toBe("Week 2");
    expect(cycleWeekLabel(3, 5)).toBeUndefined();
    expect(cycleWeekLabel(6, 8)).toBeUndefined();
  });
});

describe("expandLessons", () => {
  const slots = [
    { id: "s1", cycleDay: 1, periodKey: "1", title: "Physics HL", location: "L2" },
    { id: "s2", cycleDay: 6, periodKey: "2", title: "Maths AA HL" },
  ];
  const periods = [
    { periodKey: "1", startMinutes: 8 * 60, endMinutes: 8 * 60 + 55, timezone: "Europe/Madrid", weekdays: [] },
    { periodKey: "2", startMinutes: 9 * 60, endMinutes: 9 * 60 + 55, timezone: "Europe/Madrid", weekdays: [] },
  ];

  it("dates each lesson by its cycle day, in the period's own time zone", () => {
    const lessons = expandLessons({ days, slots, periods, from: Date.parse("2026-08-31T00:00:00Z"), to: Date.parse("2026-09-12T00:00:00Z") });
    expect(lessons.map((lesson) => `${lesson.title}@${lesson.date}`)).toEqual(["Physics HL@2026-08-31", "Maths AA HL@2026-09-07"]);
    // 08:00 in Madrid (summer time) is 06:00 UTC.
    expect(new Date(lessons[0]!.startAt).toISOString()).toBe("2026-08-31T06:00:00.000Z");
    expect(lessons[0]!.key).toBe("s1:2026-08-31");
  });

  it("keeps the wall-clock time across a daylight-saving change", () => {
    const lessons = expandLessons({ days, slots, periods, from: Date.parse("2026-09-28T00:00:00Z"), to: Date.parse("2026-11-01T00:00:00Z") });
    const physics = lessons.filter((lesson) => lesson.slotId === "s1").map((lesson) => new Date(lesson.startAt).toISOString().slice(11, 16));
    expect(physics).toEqual(["06:00", "07:00"]);
  });

  it("skips slots without a period time", () => {
    expect(expandLessons({ days, slots, periods: [], from: 0, to: Date.parse("2027-01-01") })).toEqual([]);
  });

  it("has no lesson on a day ManageBac leaves out", () => {
    const monday = expandLessons({ days, slots, periods, from: Date.parse("2026-10-12T00:00:00Z"), to: Date.parse("2026-10-13T00:00:00Z") });
    expect(monday).toEqual([]);
  });
});
