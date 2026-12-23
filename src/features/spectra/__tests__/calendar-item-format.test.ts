import { expect, it } from "vitest";
import { formatClock, formatTime, hourLabel } from "../calendar/domain/item-format";

it("writes the hours of the grid the way the person's times are written", () => {
  expect([0, 7, 12, 13, 23].map((hour) => hourLabel(hour, true))).toEqual(["12 AM", "7 AM", "12 PM", "1 PM", "11 PM"]);
  expect([0, 7, 13].map((hour) => hourLabel(hour, false))).toEqual(["00:00", "07:00", "13:00"]);
});

it("keeps the time now short enough for the hours column", () => {
  const at = Date.UTC(2026, 11, 23, 13, 32);
  expect(formatClock(at, "UTC")).toMatch(/^\d{1,2}[:.]32$/);
  expect(formatTime(at, "UTC").startsWith(formatClock(at, "UTC"))).toBe(true);
});
