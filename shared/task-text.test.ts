import { describe, expect, it } from "vitest";
import { readQuickTask, taskGroup } from "./task-text";

// Wednesday 2 December 2026, 10:00 local.
const now = new Date(2026, 11, 2, 10, 0).getTime();
const day = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();

describe("readQuickTask", () => {
  it.each([
    ["Bio essay Friday", "Bio essay", day(2026, 12, 4)],
    ["Bio essay due fri", "Bio essay", day(2026, 12, 4)],
    ["Bio essay next friday", "Bio essay", day(2026, 12, 11)],
    ["Revise wednesday", "Revise", day(2026, 12, 2)],
    ["Call Sam tomorrow", "Call Sam", day(2026, 12, 3)],
    ["Lab report in 3 days", "Lab report", day(2026, 12, 5)],
    ["TOK essay 14 Jan", "TOK essay", day(2027, 1, 14)],
    ["TOK essay Dec 20th", "TOK essay", day(2026, 12, 20)],
    ["Form 5/1", "Form", day(2027, 1, 5)],
  ])("%s", (text, title, dueAt) => {
    expect(readQuickTask(text, now)).toMatchObject({ title, dueAt, allDay: true });
  });

  it("reads a time", () => {
    expect(readQuickTask("Maths quiz tomorrow at 2pm", now)).toMatchObject({ title: "Maths quiz", dueAt: day(2026, 12, 3, 14), allDay: false });
    expect(readQuickTask("Finish slides tonight", now)).toMatchObject({ dueAt: day(2026, 12, 2, 20), allDay: false });
  });

  it("leaves a title alone when no date ends it", () => {
    expect(readQuickTask("Read Monday's notes", now)).toEqual({ title: "Read Monday's notes", allDay: true });
    expect(readQuickTask("Friday", now)).toEqual({ title: "Friday", allDay: true });
  });

  it("reads month first when asked", () => {
    expect(readQuickTask("Form 5/1", now, { monthFirst: true }).dueAt).toBe(day(2027, 5, 1));
  });
});

describe("taskGroup", () => {
  it.each([
    [{ dueAt: day(2026, 12, 1), allDay: true }, "overdue"],
    [{ dueAt: day(2026, 12, 2, 9), allDay: false }, "overdue"],
    [{ dueAt: day(2026, 12, 2), allDay: true }, "today"],
    [{ dueAt: day(2026, 12, 6, 18), allDay: false }, "week"],
    [{ dueAt: day(2026, 12, 7), allDay: true }, "later"],
    [{}, "undated"],
  ] as const)("%o is %s", (task, group) => {
    expect(taskGroup(task, now)).toBe(group);
  });
});
