import { describe, expect, it } from "vitest";
import { deadlinesInLessons } from "../calendar/domain/in-lesson";

const H = 3_600_000;
const lesson = (id: string, start: number, cls: string) => ({ id, kind: "official_event" as const, startAt: start * H, endAt: (start + 1) * H, allDay: false, cls });
const due = (id: string, at: number, cls: string) => ({ id, kind: "official_deadline" as const, startAt: at * H, endAt: at * H, allDay: false, cls });
const same = (a: { cls: string }, b: { cls: string }) => a.cls === b.cls;

describe("deadlinesInLessons", () => {
  it("puts a deadline inside a lesson of its own class", () => {
    const held = deadlinesInLessons([lesson("l1", 8, "Physics"), due("d1", 8.5, "Physics")], same);
    expect(held.get("l1")?.map((item) => item.id)).toEqual(["d1"]);
  });

  it("leaves a deadline of another class beside the lesson", () => {
    const held = deadlinesInLessons([lesson("l1", 8, "Physics"), due("d1", 8.5, "French")], same);
    expect(held.size).toBe(0);
  });

  it("finds its own class among lessons sharing the moment", () => {
    const held = deadlinesInLessons([lesson("l1", 8, "Physics"), lesson("l2", 9, "French"), due("d1", 9, "French")], same);
    expect(held.get("l2")?.map((item) => item.id)).toEqual(["d1"]);
    expect(held.has("l1")).toBe(false);
  });
});
