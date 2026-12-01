import { describe, expect, it } from "vitest";
import { heightGuard, takesHeight } from "../content-height";

describe("takesHeight", () => {
  it("follows a page that grows and shrinks normally", () => {
    const guard = heightGuard();
    expect(takesHeight(guard, 300, 0)).toBe(true);
    expect(takesHeight(guard, 420, 100)).toBe(true);
    expect(takesHeight(guard, 360, 2000)).toBe(true);
  });

  it("stops feeding a page that grows by the same step every time", () => {
    const guard = heightGuard();
    const taken = [100, 120, 140, 160, 180, 200].map((height, index) => takesHeight(guard, height, index * 50));
    expect(taken.at(-1)).toBe(false);
  });

  it("holds the taller height when a page flips between two", () => {
    const guard = heightGuard();
    const heights = [400, 416, 400, 416, 400, 416, 400];
    const taken = heights.map((height, index) => takesHeight(guard, height, index * 40));
    let shown = 0;
    heights.forEach((height, index) => {
      if (taken[index]) shown = height;
    });
    expect(shown).toBe(416);
    expect(taken.slice(4).filter((value, index) => value && heights[index + 4] === 400)).toEqual([]);
  });

  it("lets a page shrink again once it has settled", () => {
    const guard = heightGuard();
    [400, 416, 400, 416, 400].forEach((height, index) => takesHeight(guard, height, index * 40));
    expect(takesHeight(guard, 300, 5000)).toBe(true);
  });
});
