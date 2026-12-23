import { describe, expect, it } from "vitest";
import { calendarLocalTimeToEpoch, normalizeCalendarTimeInput } from "../../../../shared/calendar-time";
import { parseApplicationCommand } from "@/app/api/spectra/run/harness/application-commands";
import { calendarSemanticAction, interpretCalendarMutationResult } from "../calendar/domain/command";

describe("Calendar wall-time intent", () => {
  it("allows a task card to be scheduled by artifact id, leaving root resolution to Calendar", () => {
    const { args } = parseApplicationCommand("schedule_calendar_task", { planArtifactId: "task-card", startLocal: "2026-10-31T10:00", endLocal: "2026-10-31T10:45", timezone: "Europe/Madrid" });
    expect(calendarSemanticAction("schedule_calendar_task", args)).toMatchObject({ type: "calendar.schedule_task", planArtifactId: "task-card" });
  });
  it.each([
    ["2026-09-21T13:00", "Europe/Madrid", "2026-09-21T11:00:00.000Z"],
    ["2026-01-21T13:00", "Europe/Madrid", "2026-01-21T12:00:00.000Z"],
    ["2026-09-21T13:00", "Asia/Kathmandu", "2026-09-21T07:15:00.000Z"],
    ["2026-09-21T13:00", "UTC", "2026-09-21T13:00:00.000Z"],
  ])("preserves %s in %s", (local, zone, expected) => {
    expect(new Date(calendarLocalTimeToEpoch(local, zone)).toISOString()).toBe(expected);
  });
  it("takes a to-do due at a moment or with no date, and a move that keeps its length", () => {
    const at = { startLocal: "2026-10-31T23:59", endLocal: "2026-10-31T23:59", timezone: "Europe/Madrid" };
    const todo = (time: object) => {
      const { args } = parseApplicationCommand("create_calendar_personal_event", { kind: "task", title: "Trig worksheet", timezone: "Europe/Madrid", ...time });
      const action = calendarSemanticAction("create_calendar_personal_event", args);
      const wire = { id: "todo", kind: "task", title: "Trig worksheet", startAt: args.startAt, endAt: args.endAt, allDay: true, timezone: "Europe/Madrid", timePrecision: "exact", status: "active", sourceLocked: false, linkedWorkIds: [], revision: 1 };
      return interpretCalendarMutationResult(action, wire).postcondition;
    };
    expect(todo(at)).toMatchObject({ kind: "task", startAt: Date.parse("2026-10-31T22:59Z") });
    expect(todo({})).toMatchObject({ kind: "task", startAt: undefined });
    expect(() => calendarSemanticAction("create_calendar_personal_event", { title: "Dentist", startAt: 5, endAt: 5, timezone: "UTC" })).toThrow("RANGE_INVALID");
    expect(calendarSemanticAction("move_calendar_block", { itemId: "block", startAt: 5, expectedRevision: 1 })).toEqual({ type: "calendar.move_work_block", itemId: "block", startAt: 5, expectedRevision: 1 });
  });
  it("rejects a skipped hour and asks which repeated hour is intended", () => {
    expect(() => calendarLocalTimeToEpoch("2026-03-29T02:30", "Europe/Madrid")).toThrow("NONEXISTENT");
    expect(() => calendarLocalTimeToEpoch("2026-10-25T02:30", "Europe/Madrid")).toThrow("AMBIGUOUS");
    const first = calendarLocalTimeToEpoch("2026-10-25T02:30", "Europe/Madrid", "earlier");
    const second = calendarLocalTimeToEpoch("2026-10-25T02:30", "Europe/Madrid", "later");
    expect(second - first).toBe(3_600_000);
  });
  it("does not silently accept invalid dates/zones or conflicting epoch values", () => {
    expect(() => calendarLocalTimeToEpoch("2026-02-30T13:00", "Europe/Madrid")).toThrow("INVALID");
    expect(() => calendarLocalTimeToEpoch("2026-09-21T13:00", "Europe/Nowhere")).toThrow("TIMEZONE_INVALID");
    expect(() => normalizeCalendarTimeInput({ startLocal: "2026-09-21T13:00", timezone: "Europe/Madrid", startAt: Date.parse("2026-09-21T12:00Z") })).toThrow("TIME_MISMATCH");
  });
  it("normalizes application aliases and wall times through the command contract", () => {
    const args = { planArtifactId: "task", planTaskId: "task-1", startLocal: "2026-09-21T13:00", endLocal: "2026-09-21T14:00", timezone: "Europe/Madrid" };
    const canonical = parseApplicationCommand("schedule_calendar_task", args);
    expect(parseApplicationCommand("calendar.schedule", args)).toEqual(canonical);
    expect(canonical.args.startAt).toBe(Date.parse("2026-09-21T11:00Z"));
    expect(canonical.args.endAt).toBe(Date.parse("2026-09-21T12:00Z"));
    const backwards = parseApplicationCommand("schedule_calendar_task", { ...args, endLocal: "2026-09-21T12:00" });
    expect(() => calendarSemanticAction("schedule_calendar_task", backwards.args)).toThrow("RANGE_INVALID");
  });
});
