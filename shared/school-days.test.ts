import { describe, expect, it } from "vitest";
import { cycleDayOn, cycleWeekLabel, daysOffFromEvents, expandLessons, schoolDays, type SchoolCalendar } from "./school-days";

// 2026-08-31 is a Monday.
const base: SchoolCalendar = {
  yearStartsOn: "2026-08-01",
  yearEndsOn: "2027-07-31",
  terms: [{ startsOn: "2026-08-31", endsOn: "2026-12-18" }],
  cycleLength: 10,
};
const weekOf = (days: ReturnType<typeof schoolDays>, date: string) => cycleWeekLabel(cycleDayOn(days, date), 10);

describe("schoolDays", () => {
  it("counts weekdays inside terms only", () => {
    const days = schoolDays(base);
    expect(days[0]).toEqual({ date: "2026-08-31", cycleDay: 1 });
    expect(cycleDayOn(days, "2026-09-07")).toBe(6);
    expect(cycleDayOn(days, "2026-09-05")).toBeUndefined();
    expect(days.at(-1)!.date).toBe("2026-12-18");
  });

  it("keeps the old rule without term dates: day 1 is the first Monday of the year", () => {
    const days = schoolDays({ ...base, terms: [] });
    expect(days[0]).toEqual({ date: "2026-08-03", cycleDay: 1 });
  });

  it("continues the cycle after a holiday week: the week after shows the week that fell in the holiday", () => {
    // Week 1 from 12 Oct, then a holiday week 19 Oct: without it that week would be Week 2.
    const holiday = { ...base, daysOff: [{ startsOn: "2026-10-19", endsOn: "2026-10-23" }] };
    expect(weekOf(schoolDays(base), "2026-10-12")).toBe("Week 1");
    expect(weekOf(schoolDays(base), "2026-10-19")).toBe("Week 2");
    expect(weekOf(schoolDays(holiday), "2026-10-19")).toBeUndefined();
    expect(weekOf(schoolDays(holiday), "2026-10-26")).toBe("Week 2");
  });

  it("starts again at Week 1 after a break when the school says so", () => {
    const days = schoolDays({ ...base, breakRule: "restart", daysOff: [{ startsOn: "2026-10-12", endsOn: "2026-10-16" }] });
    expect(cycleDayOn(days, "2026-10-19")).toBe(1);
  });

  it("a single day off moves the rotation by one day, not a week", () => {
    const days = schoolDays({ ...base, daysOff: [{ startsOn: "2026-09-02" }] });
    expect(cycleDayOn(days, "2026-09-02")).toBeUndefined();
    expect(cycleDayOn(days, "2026-09-03")).toBe(3);
  });

  it("'This week is Week 2' moves every later week", () => {
    const corrected = schoolDays({ ...base, corrections: [{ weekOf: "2026-10-14", week: 2 }] });
    expect(weekOf(corrected, "2026-10-05")).toBe(weekOf(schoolDays(base), "2026-10-05"));
    expect(cycleDayOn(corrected, "2026-10-12")).toBe(6);
    expect(weekOf(corrected, "2026-10-19")).toBe("Week 1");
    expect(weekOf(corrected, "2026-10-26")).toBe("Week 2");
  });

  it("follows the cycle day the provider names for a date", () => {
    const days = schoolDays({ ...base, providerCycleDays: { "2026-09-01": 7 } });
    expect(cycleDayOn(days, "2026-09-01")).toBe(7);
    expect(cycleDayOn(days, "2026-09-02")).toBe(8);
  });
});

describe("expandLessons", () => {
  const days = schoolDays(base);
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
    const lessons = expandLessons({ days, slots, periods, from: Date.parse("2026-10-05T00:00:00Z"), to: Date.parse("2026-11-01T00:00:00Z") });
    const physics = lessons.filter((lesson) => lesson.slotId === "s1").map((lesson) => new Date(lesson.startAt).toISOString().slice(11, 16));
    expect(physics).toEqual(["06:00", "07:00"]);
  });

  it("skips slots without a period time", () => {
    expect(expandLessons({ days, slots, periods: [], from: 0, to: Date.parse("2027-01-01") })).toEqual([]);
  });
});

describe("daysOffFromEvents", () => {
  it("reads holidays from all-day school events, not ordinary ones", () => {
    const day = (date: string) => Date.parse(`${date}T00:00:00Z`);
    expect(
      daysOffFromEvents([
        { title: "Autumn half term", allDay: true, startAt: day("2026-10-19"), endAt: day("2026-10-24") },
        { title: "Sports day", allDay: true, startAt: day("2026-10-02"), endAt: day("2026-10-03") },
        { title: "Holiday party", allDay: false, startAt: day("2026-12-17"), endAt: day("2026-12-17") + 3_600_000 },
      ]),
    ).toEqual([{ startsOn: "2026-10-19", endsOn: "2026-10-23" }]);
  });
});
