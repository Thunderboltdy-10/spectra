import { describe, expect, it } from "vitest";
import { placeTooltip } from "./tooltip";

const view = { width: 1000, height: 800 };
const box = (left: number, top: number, width = 40, height = 20) => ({ left, top, width, height, right: left + width, bottom: top + height });

/* 08, "Hints": a tooltip never leaves the window; it flips, then slides inside. */
describe("tooltip placement", () => {
  it("sits above its control when there is room", () => {
    expect(placeTooltip(box(480, 400), { width: 80, height: 24 }, "top", view)).toEqual({ left: 460, top: 368 });
  });
  it("flips below a control at the top of the window", () => {
    expect(placeTooltip(box(480, 4), { width: 80, height: 24 }, "top", view).top).toBe(32);
  });
  it("flips left of a control at the right edge", () => {
    expect(placeTooltip(box(950, 400), { width: 120, height: 24 }, "right", view).left).toBe(822);
  });
  it("slides back inside the left edge", () => {
    expect(placeTooltip(box(0, 400), { width: 200, height: 24 }, "bottom", view).left).toBe(6);
  });
});
