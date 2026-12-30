import { describe, expect, it } from "vitest";
import {
  calendarSemanticAction,
  calendarUndoInverse,
  interpretCalendarMutationResult,
  isCalendarMutationCommand,
  normalizeCalendarCommand,
} from "../calendar/domain/command";

describe("S9-AI residual honesty (Calendar)", () => {
  it("normalizes legacy Calendar aliases onto one operation identity", () => {
    expect(normalizeCalendarCommand("calendar.scheduleTask")).toBe(
      "schedule_calendar_task",
    );
    expect(normalizeCalendarCommand("calendar.move_work_block")).toBe(
      "move_calendar_block",
    );
    expect(isCalendarMutationCommand("calendar.resize")).toBe(true);
    expect(isCalendarMutationCommand("navigate_spectra")).toBe(false);
  });

  it("interprets schedule results with shared postcondition and undo identity", () => {
    const action = calendarSemanticAction("schedule_calendar_task", {
      planArtifactId: "planner-1",
      planTaskId: "task-1",
      startAt: 1000,
      endAt: 2000,
      timezone: "UTC",
    });
    const { item } = interpretCalendarMutationResult(action, {
      id: "block-1",
      kind: "scheduled_work_block",
      title: "Essay",
      startAt: 1000,
      endAt: 2000,
      allDay: false,
      timezone: "UTC",
      timePrecision: "exact",
      status: "active",
      sourceLocked: false,
      planArtifactId: "planner-1",
      planTaskId: "task-1",
      linkedWorkIds: ["planner-1"],
      revision: 1,
    });
    expect(calendarUndoInverse("schedule_calendar_task", item)).toMatchObject({
      kind: "remove_work_block",
      itemId: "block-1",
      convexMutation: "calendar:removePersonalItem",
    });
  });
});
