import { describe, expect, it } from "vitest";
import { handleCursor, resizeBox, resizeRotatedBox } from "../resize";

const start = { x: 100, y: 100, width: 200, height: 100 };

describe("resizeBox", () => {
  it("keeps the opposite corner still when pulling the top-left corner", () => {
    expect(resizeBox(start, "nw", -20, -10)).toEqual({ x: 80, y: 90, width: 220, height: 110 });
  });

  it("moves one edge only from an edge handle", () => {
    expect(resizeBox(start, "w", 30, 50)).toEqual({ x: 130, y: 100, width: 170, height: 100 });
    expect(resizeBox(start, "s", 30, 50)).toEqual({ x: 100, y: 100, width: 200, height: 150 });
  });

  it("never turns inside out, and holds the far edge at the minimum", () => {
    expect(resizeBox(start, "nw", 500, 500, { minWidth: 40, minHeight: 30 })).toEqual({ x: 260, y: 170, width: 40, height: 30 });
  });

  it("keeps proportions from a corner, following the larger pull", () => {
    expect(resizeBox(start, "se", 100, 0, { keepAspect: true })).toEqual({ x: 100, y: 100, width: 300, height: 150 });
    const nw = resizeBox(start, "nw", 0, -50, { keepAspect: true });
    expect(nw).toEqual({ x: 0, y: 50, width: 300, height: 150 });
  });

  it("grows the other side from the middle when an edge keeps proportions", () => {
    expect(resizeBox(start, "e", 200, 0, { keepAspect: true })).toEqual({ x: 100, y: 50, width: 400, height: 200 });
  });
});

describe("handleCursor", () => {
  it("turns with the object", () => {
    expect(handleCursor("e")).toBe("ew-resize");
    expect(handleCursor("e", 90)).toBe("ns-resize");
    expect(handleCursor("se", 45)).toBe("ns-resize");
  });
});

describe("resizeRotatedBox", () => {
  const corner = (box: { x: number; y: number; width: number; height: number }, rotation: number, sx: number, sy: number) => {
    const angle = (rotation * Math.PI) / 180;
    const ox = (sx - 0.5) * box.width, oy = (sy - 0.5) * box.height;
    return [box.x + box.width / 2 + ox * Math.cos(angle) - oy * Math.sin(angle), box.y + box.height / 2 + ox * Math.sin(angle) + oy * Math.cos(angle)];
  };

  it("is plain resizing when the box is square to the page", () => {
    expect(resizeRotatedBox(start, 0, "se", 10, 20)).toEqual(resizeBox(start, "se", 10, 20));
  });

  it("keeps the opposite corner still on screen for a turned box", () => {
    const before = corner(start, 30, 0, 0);
    const after = resizeRotatedBox(start, 30, "se", 40, 25);
    const still = corner(after, 30, 0, 0);
    expect(still[0]).toBeCloseTo(before[0]!, 6);
    expect(still[1]).toBeCloseTo(before[1]!, 6);
    expect(after.width).toBeGreaterThan(start.width);
  });

  it("reads a pull along a quarter-turned box's own side", () => {
    // Turned 90 degrees, pulling the east handle straight down widens it.
    const after = resizeRotatedBox(start, 90, "e", 0, 30);
    expect(after.width).toBeCloseTo(230, 6);
    expect(after.height).toBeCloseTo(100, 6);
  });
});
