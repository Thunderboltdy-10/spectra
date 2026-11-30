import { describe, expect, it } from "vitest";
import { dueLabel, groupTasks, OLD_LATE_MS, plainNotes, type TaskRow } from "../calendar/domain/tasks";
import { calendarViewOf } from "../calendar/domain/views";

/*
 * The Tasks page's grouping and wording (docs/workspace/04, "Tasks"). Times
 * are built in local time, the way the page reads them.
 */

// Wednesday 2 December 2026, 10:00 local.
const NOW = new Date(2026, 11, 2, 10, 0).getTime();
const at = (day: number, hour = 0, minute = 0, month = 11, year = 2026) => new Date(year, month, day, hour, minute).getTime();

let n = 0;
function row(extra: Partial<TaskRow>): TaskRow {
  n += 1;
  return { key: `k${n}`, id: `i${n}`, source: "spectra", title: `Task ${n}`, allDay: false, done: false, ...extra };
}

describe("groupTasks", () => {
  it("puts each open task in its group, in order, and leaves empty groups out", () => {
    const { sections } = groupTasks(
      [
        row({ title: "late", dueAt: at(1, 9) }),
        row({ title: "earlier today", dueAt: at(2, 8) }),
        row({ title: "today", dueAt: at(2, 17) }),
        row({ title: "friday", dueAt: at(4, 9) }),
        row({ title: "next week", dueAt: at(9, 9) }),
        row({ title: "no date" }),
      ],
      NOW,
    );
    expect(sections.map((section) => [section.id, section.rows.map((task) => task.title)])).toEqual([
      ["overdue", ["late", "earlier today"]],
      ["today", ["today"]],
      ["week", ["friday"]],
      ["later", ["next week"]],
      ["undated", ["no date"]],
    ]);
  });

  it("keeps an all-day task due today in Today, not Overdue", () => {
    const { sections } = groupTasks([row({ dueAt: at(2), allDay: true })], NOW);
    expect(sections.map((section) => section.id)).toEqual(["today"]);
  });

  it("folds tasks late by more than two months away, newest first", () => {
    const longAgo = NOW - OLD_LATE_MS - 3 * 86_400_000;
    const { sections, old } = groupTasks([row({ title: "older", dueAt: longAgo - 86_400_000 }), row({ title: "old", dueAt: longAgo }), row({ title: "recent", dueAt: at(30, 9, 0, 10) })], NOW);
    expect(old.map((task) => task.title)).toEqual(["old", "older"]);
    expect(sections[0]?.rows.map((task) => task.title)).toEqual(["recent"]);
  });

  it("lists done tasks apart, the most recently done first, and undated ones newest first", () => {
    const { sections, done } = groupTasks(
      [
        row({ title: "done first", done: true, doneAt: NOW - 5_000 }),
        row({ title: "done last", done: true, doneAt: NOW - 1_000 }),
        row({ title: "added before", createdAt: 1 }),
        row({ title: "added after", createdAt: 2 }),
      ],
      NOW,
    );
    expect(done.map((task) => task.title)).toEqual(["done last", "done first"]);
    expect(sections[0]?.rows.map((task) => task.title)).toEqual(["added after", "added before"]);
  });
});

describe("dueLabel", () => {
  const label = (dueAt: number, allDay = false) => dueLabel({ dueAt, allDay }, NOW);

  it("says when, the way a person would", () => {
    expect(label(at(2), true)).toEqual({ text: "Today", late: false });
    expect(label(at(3), true)).toEqual({ text: "Tomorrow", late: false });
    expect(label(at(1), true)).toEqual({ text: "Yesterday", late: true });
    expect(label(at(28, 0, 0, 10), true)).toEqual({ text: "4 days late", late: true });
    expect(label(at(5), true)?.text).toMatch(/^Sat/);
    expect(label(at(24), true)?.text).toMatch(/24/);
    expect(label(at(7, 0, 0, 0, 2027), true)?.text).toMatch(/2027/);
  });

  it("adds the time for a timed task and marks it late once it passes", () => {
    const morning = label(at(2, 8, 30));
    expect(morning?.late).toBe(true);
    expect(morning?.text).toMatch(/^Today 0?8:30/);
    expect(label(at(2, 17))?.late).toBe(false);
  });

  it("has nothing to say without a date", () => {
    expect(dueLabel({ allDay: false }, NOW)).toBeNull();
  });
});

describe("plainNotes", () => {
  it("turns a school task's HTML into its words, a line per paragraph", () => {
    expect(plainNotes("<p>Read <b>chapter&nbsp;3</b></p><p>Answer Q1 &amp; Q2</p><br><ul><li>Bring&#39;s book</li></ul>")).toBe("Read chapter 3\nAnswer Q1 & Q2\nBring's book");
    expect(plainNotes(undefined)).toBe("");
  });
});

describe("calendar views by address", () => {
  it("reads only the views the Calendar has", () => {
    expect(calendarViewOf("month")).toBe("month");
    expect(calendarViewOf("timetable")).toBe("timetable");
    expect(calendarViewOf("year")).toBeUndefined();
    expect(calendarViewOf(undefined)).toBeUndefined();
  });
});
