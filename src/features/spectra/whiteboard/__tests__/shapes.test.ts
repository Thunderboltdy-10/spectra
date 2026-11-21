import { describe, expect, it } from "vitest";
import { SHAPE_KINDS, shapeKind, shapePath, shapeTextInset } from "../shapes";

describe("board shapes", () => {
  it("reads older names and falls back to a rounded rectangle", () => {
    expect(shapeKind("rounded-rectangle")).toBe("rounded");
    expect(shapeKind("circle")).toBe("ellipse");
    expect(shapeKind("diamond")).toBe("diamond");
    expect(shapeKind(undefined)).toBe("rounded");
    expect(shapeKind("cloud")).toBe("rounded");
  });

  it("draws every kind inside its box, inset by half the stroke", () => {
    for (const kind of SHAPE_KINDS) {
      const path = shapePath(kind, 200, 100, 2);
      expect(path.startsWith("M")).toBe(true);
      expect(path.endsWith("Z")).toBe(true);
      const numbers = [...path.matchAll(/-?\d+(?:\.\d+)?/g)].map((match) => Number(match[0]));
      expect(Math.min(...numbers)).toBeGreaterThanOrEqual(0);
    }
    expect(shapePath("diamond", 100, 60)).toBe("M50 0 L100 30 L50 60 L0 30 Z");
    expect(shapePath("rectangle", 10, 10, 1)).toBe("M1 1 L9 1 L9 9 L1 9 Z");
  });

  it("keeps words away from a narrow shape's points", () => {
    expect(shapeTextInset("diamond").x).toBeGreaterThan(shapeTextInset("rectangle").x);
  });
});
