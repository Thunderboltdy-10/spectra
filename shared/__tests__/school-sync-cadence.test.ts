import { describe, expect, it } from "vitest";
import { SCHOOL_SYNC_GRID_MS, shapeAutoRunAt } from "../school-sync";

const madrid = "Europe/Madrid";
/** 2026-12-07 at the given Madrid wall time (UTC+1 in December). */
const at = (hour: number, minute = 0) => Date.UTC(2026, 11, 7, hour - 1, minute);

describe("shapeAutoRunAt", () => {
  it("rounds a run up to the shared ten-minute grid, so students due together share a wake-up", () => {
    const shaped = shapeAutoRunAt("current_tasks", at(14, 3), madrid);
    expect(shaped % SCHOOL_SYNC_GRID_MS).toBe(0);
    expect(shaped).toBe(at(14, 10));
    expect(shapeAutoRunAt("current_tasks", at(14, 10), madrid)).toBe(at(14, 10));
  });

  it("moves frequent background runs out of the school's night to six in the morning", () => {
    expect(shapeAutoRunAt("current_tasks", at(23, 20), madrid)).toBe(Date.UTC(2026, 11, 8, 5, 0));
    expect(shapeAutoRunAt("current_tasks", at(3, 45), madrid)).toBe(at(6));
    expect(shapeAutoRunAt("grades", at(22), madrid)).toBe(Date.UTC(2026, 11, 8, 5, 0));
    expect(shapeAutoRunAt("current_tasks", at(21, 55), madrid)).toBe(at(22));
  });

  it("leaves daily kinds at their time, and reads UTC without a timezone", () => {
    expect(shapeAutoRunAt("classes", at(23, 20), madrid)).toBe(at(23, 20));
    expect(shapeAutoRunAt("current_tasks", Date.UTC(2026, 11, 7, 23, 0), undefined)).toBe(Date.UTC(2026, 11, 8, 6, 0));
  });
});
