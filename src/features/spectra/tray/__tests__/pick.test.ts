import { describe, expect, it } from "vitest";
import { pickChange, type PickCursor } from "../pick";

const order = ["a", "b", "c", "d", "e"];
const nowhere: PickCursor = { anchorId: null, cursorId: null };

/** Presses in turn, from what is picked already. */
function press(steps: Array<[string, "toggle" | "range"]>, start: string[] = []) {
  const held = new Set(start);
  let cursor = nowhere;
  for (const [id, intent] of steps) {
    const change = pickChange(order, cursor, id, intent, (other) => held.has(other));
    change.remove.forEach((other) => held.delete(other));
    change.add.forEach((other) => held.add(other));
    cursor = change.cursor;
  }
  return [...held].sort();
}

describe("Picking with Ctrl and Shift", () => {
  it("adds one at a time and takes out the one pressed again", () => {
    expect(press([["a", "toggle"], ["c", "toggle"]])).toEqual(["a", "c"]);
    expect(press([["a", "toggle"], ["c", "toggle"], ["a", "toggle"]])).toEqual(["c"]);
  });

  it("draws a range from the last one pressed, longer or shorter, either way", () => {
    expect(press([["b", "toggle"], ["d", "range"]])).toEqual(["b", "c", "d"]);
    expect(press([["b", "toggle"], ["e", "range"], ["c", "range"]])).toEqual(["b", "c"]);
    expect(press([["c", "toggle"], ["e", "range"], ["a", "range"]])).toEqual(["a", "b", "c"]);
  });

  it("keeps what was gathered elsewhere", () => {
    expect(press([["b", "toggle"], ["c", "range"]], ["elsewhere"])).toEqual(["b", "c", "elsewhere"]);
  });

  it("picks just the one when the range has nowhere to start from", () => {
    expect(press([["d", "range"]])).toEqual(["d"]);
  });
});
