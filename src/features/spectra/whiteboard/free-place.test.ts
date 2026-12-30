import { describe, expect, it } from "vitest";
import { freePlace } from "./free-place";

const size = { width: 400, height: 300 };
const box = (x: number, y: number) => ({ x, y, ...size });

describe("where a new embed goes on a board", () => {
  it("is the middle when nothing is there", () => {
    expect(freePlace([], size, { x: 500, y: 400 })).toEqual({ x: 300, y: 250 });
  });

  it("never covers what is already there, however many were added", () => {
    const taken: Array<ReturnType<typeof box>> = [];
    for (let index = 0; index < 9; index += 1) {
      const at = freePlace(taken, size, { x: 500, y: 400 });
      for (const other of taken)
        expect(at.x >= other.x + other.width || at.x + size.width <= other.x || at.y >= other.y + other.height || at.y + size.height <= other.y).toBe(true);
      taken.push(box(at.x, at.y));
    }
  });

  it("stays in the middle when something larger than the reach fills everything around it", () => {
    expect(freePlace([{ x: -20_000, y: -20_000, width: 40_000, height: 40_000 }], size, { x: 500, y: 400 })).toEqual({ x: 300, y: 250 });
  });
});
