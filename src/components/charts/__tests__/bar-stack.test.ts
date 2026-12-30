import { describe, expect, it } from "vitest";
import { mostOf, stackOf, stopsOf } from "../bar-stack";

describe("a bar of touching bars", () => {
  it("is as tall as its share of the tallest, and nothing where nothing was used", () => {
    expect(mostOf([{ values: [1, 2] }, { values: [5, 5] }, { values: [] }])).toBe(10);
    expect(stackOf([2, 3], 10).height).toBe(0.5);
    expect(stackOf([0, 0], 10)).toEqual({ height: 0, parts: [] });
    expect(stackOf([0, 0], 0).height).toBe(0);
  });

  it("shows the smallest beside something a thousand times its size, without growing past the top", () => {
    const { height, parts } = stackOf([1, 1_000_000], 1_000_001);
    expect(height).toBe(1);
    expect(parts[0]!.to - parts[0]!.from).toBeGreaterThan(0.03);
    expect(parts[1]!.to).toBeCloseTo(1);
  });

  it("leaves out what is not there and keeps the others in their order", () => {
    expect(stackOf([4, 0, 6], 10).parts.map(({ part, from, to }) => [part, Number(from.toFixed(3)), Number(to.toFixed(3))])).toEqual([[0, 0, 0.4], [2, 0.4, 1]]);
  });

  it("goes up through its colours without ever turning back", () => {
    for (const values of [[1, 1, 1], [1, 900, 1], [50, 0, 1, 7]]) {
      const stops = stopsOf(stackOf(values, 1000)).map((stop) => stop.at);
      expect(stops[0]).toBe(0);
      expect(stops.at(-1)).toBeCloseTo(1);
      expect([...stops].sort((a, b) => a - b)).toEqual(stops);
    }
  });
});
