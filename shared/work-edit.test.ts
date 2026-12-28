import { describe, expect, it } from "vitest";
import { UNDATED, sourceDate, unedited, workEdited } from "./work-edit";

const text = (words: string, extra: object = {}) => ({ title: "Cells", content: { schemaVersion: 1, blocks: [{ id: "a", text: words, ...extra }] } });

describe("what counts as editing a work", () => {
  it("is words that change, not ids and defaults filled in on opening", () => {
    expect(workEdited(text("One"), text("One", { blockId: "b1", align: null, bold: false, marks: [] }))).toBe(false);
    expect(workEdited(text("One"), { title: "Cells", content: { blocks: [{ text: "One", id: "z" }], schemaVersion: 2 } })).toBe(false);
    expect(workEdited(text("One"), text("Two"))).toBe(true);
    expect(workEdited(text("One"), { ...text("One"), title: "Cell theory" })).toBe(true);
  });

  it("moves an unedited row on without giving it a new date", () => {
    expect(unedited(1_000)).toBe(1_001);
  });
});

describe("the date of something brought in", () => {
  const now = Date.UTC(2026, 11, 28);
  it("is the file's own, never later than now, and none when it isn't known", () => {
    expect(sourceDate(Date.UTC(2025, 2, 3), now)).toBe(Date.UTC(2025, 2, 3));
    expect(sourceDate(now + 60_000, now)).toBe(now);
    expect(sourceDate(undefined, now)).toBe(UNDATED);
    expect(sourceDate(Number.NaN, now)).toBe(UNDATED);
    expect(sourceDate(0, now)).toBe(UNDATED);
  });
});
