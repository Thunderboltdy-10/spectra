import { describe, expect, it } from "vitest";
import { outsideTaskLines } from "./convex-backend";

/* The Google Tasks and To Do part of read_calendar: what the AI needs to tick one off. */

const day = (iso: string) => Date.parse(`${iso}T12:00:00Z`);
const week = { from: day("2026-12-28"), to: day("2027-01-04") };
const tasks = [
  { id: "t1", title: "Buy paint", dueAt: day("2026-12-20") },
  { id: "t2", title: "Call Ana" },
  { id: "t3", title: "Print the poster", doneAt: day("2026-12-29") },
  { id: "t4", title: "Old errand", doneAt: day("2026-11-02") },
  { id: "t5", title: "Next month", dueAt: day("2027-01-20") },
];

describe("tasks kept in Google Tasks and To Do", () => {
  it("names those still open or done in the days asked for, each with its id", () => {
    expect(outsideTaskLines(tasks, week, "UTC").split("\n")).toEqual([
      "From Google Tasks and To Do:",
      "- Buy paint, due Sun 20 Dec, itemId t1",
      "- Call Ana, no day, itemId t2",
      "- Print the poster, no day, done, itemId t3",
    ]);
  });

  it("finds one by its name whenever it was, and says nothing when there are none", () => {
    expect(outsideTaskLines(tasks, { ...week, title: "old err" }, "UTC")).toContain("Old errand, no day, done, itemId t4");
    expect(outsideTaskLines([], week, "UTC")).toBe("");
  });
});
