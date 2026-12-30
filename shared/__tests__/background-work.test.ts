import { describe, expect, it } from "vitest";
import { beforeTheyCome, usualSlots, withOpening, type OpenedDay } from "../background-work";
import { zonedDay, zonedInstant, zonedParts } from "../zoned-time";

const MADRID = "Europe/Madrid";
const at = (day: string, time: string) => zonedInstant(day, time, MADRID);
const said = (instant: number) => {
  const { hour, minute } = zonedParts(instant, MADRID);
  return `${zonedDay(instant, MADRID)} ${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
};
const fallback = { wake: "07:00", schoolEnds: "15:30" };
const slot = (time: string) => Number(time.slice(0, 2)) * 2 + (time.endsWith("30") ? 1 : 0);
/** Weekdays from Monday 30 November 2026, opened at these times. */
const weekdays = (count: number, ...times: string[]): OpenedDay[] => {
  const days = [];
  for (let n = 0; days.length < count; n += 1) if (n % 7 < 5) days.push({ day: new Date(Date.UTC(2026, 10, 30 + n)).toISOString().slice(0, 10), slots: times.map(slot) });
  return days;
};

describe("when they usually come", () => {
  it("uses the brief's time and the end of school until there are five days", () => {
    // Tuesday 1 December.
    expect(said(beforeTheyCome([], at("2026-12-01", "05:00"), MADRID, fallback))).toBe("2026-12-01 06:40");
    expect(said(beforeTheyCome(weekdays(4, "20:00"), at("2026-12-04", "09:00"), MADRID, fallback))).toBe("2026-12-04 15:10");
    // School ends on no weekend day.
    expect(said(beforeTheyCome([], at("2026-12-05", "09:00"), MADRID, fallback))).toBe("2026-12-06 06:40");
  });
  it("then comes twenty minutes before the half hour they open it in", () => {
    const days = weekdays(10, "16:30", "21:00");
    expect(said(beforeTheyCome(days, at("2026-12-14", "09:00"), MADRID, fallback))).toBe("2026-12-14 16:10");
    expect(said(beforeTheyCome(days, at("2026-12-14", "16:15"), MADRID, fallback))).toBe("2026-12-14 20:40");
  });
  it("tells weekdays and weekends apart", () => {
    const days = [...weekdays(10, "16:30"), { day: "2026-12-05", slots: [slot("11:00")] }, { day: "2026-12-06", slots: [slot("11:00")] }];
    expect(usualSlots(days, true, "2026-12-12")).toEqual([slot("11:00")]);
    expect(said(beforeTheyCome(days, at("2026-12-12", "08:00"), MADRID, fallback))).toBe("2026-12-12 10:40");
  });
  it("counts the last four weeks most", () => {
    const old = weekdays(15, "20:00");
    const recent = [18, 19, 20, 21, 22].map((day) => ({ day: `2027-01-${day}`, slots: [slot("08:00")] }));
    expect(usualSlots([...old, ...recent], false, "2027-01-23")).toEqual([slot("08:00")]);
  });
  it("keeps the hour when the clocks change", () => {
    const days = [22, 23, 24, 25, 26].map((day) => ({ day: `2027-03-${day}`, slots: [slot("16:30")] }));
    // Summer time begins on Sunday 28 March 2027.
    expect(said(beforeTheyCome(days, at("2027-03-26", "18:00"), MADRID, { wake: "09:00", schoolEnds: "15:30" }))).toBe("2027-03-27 08:40");
    expect(said(beforeTheyCome(days, at("2027-03-28", "18:00"), MADRID, fallback))).toBe("2027-03-29 16:10");
  });
  it("keeps each half hour of a day once, and forgets old days", () => {
    const once = withOpening([], at("2026-12-01", "16:40"), MADRID);
    expect(once).toEqual([{ day: "2026-12-01", slots: [33] }]);
    expect(withOpening(once, at("2026-12-01", "16:55"), MADRID)).toBe(once);
    expect(withOpening(once, at("2027-03-01", "10:00"), MADRID)).toEqual([{ day: "2027-03-01", slots: [20] }]);
  });
});
