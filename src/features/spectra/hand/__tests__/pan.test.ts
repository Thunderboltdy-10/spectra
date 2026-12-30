import { describe, expect, it } from "vitest";
import { viewFor } from "../pan";

const size = { width: 480, height: 600 };
const node = (left: number, top: number) => ({ left, top, right: left + 260, bottom: top + 140 });

describe("bringing a board to what is written on it", () => {
  it("stays where it is while the note can be seen and read", () => {
    const view = { x: 0, y: 0, zoom: 1 };
    expect(viewFor(view, node(60, 60), size)).toBe(view);
  });

  it("moves to a note out of view, above the island, without coming closer", () => {
    const view = viewFor({ x: 0, y: 0, zoom: 1 }, node(700, 900), size);
    expect(view.zoom).toBe(1);
    expect(view.x + size.width / 2).toBeCloseTo(830);
    expect((970 - view.y) * view.zoom).toBeLessThan(size.height * 0.5);
  });

  it("comes close enough to read, and only as far as the note fits", () => {
    expect(viewFor({ x: 0, y: 0, zoom: 0.3 }, node(100, 100), size).zoom).toBeGreaterThan(0.6);
    expect(viewFor({ x: 0, y: 0, zoom: 1 }, { left: 0, top: 0, right: 900, bottom: 200 }, size).zoom).toBeLessThan(0.5);
  });

  it("does not move on every frame for something too large to read", () => {
    const wide = { left: 0, top: 0, right: 900, bottom: 200 };
    const once = viewFor({ x: 0, y: 0, zoom: 1 }, wide, size);
    const again = viewFor(once, wide, size);
    expect(again.zoom).toBeCloseTo(once.zoom);
    expect(again.x).toBeCloseTo(once.x);
  });
});
