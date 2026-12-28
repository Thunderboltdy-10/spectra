import { describe, expect, it } from "vitest";
import { BAND, bandScroll, reachMs, reachPoint, springStep } from "../motion";

describe("how Spectra's cursor moves", () => {
  it("takes longer for a far or a small target, and never long", () => {
    expect(reachMs(900, 20)).toBeGreaterThan(reachMs(200, 20));
    expect(reachMs(400, 14)).toBeGreaterThan(reachMs(400, 120));
    expect(reachMs(2_500, 14)).toBeLessThan(450);
  });

  it("starts and lands exactly, bows a little on the way, and follows a target that moves", () => {
    const from = { x: 0, y: 0 };
    expect(reachPoint(from, { x: 300, y: 0 }, 0)).toEqual(from);
    const end = reachPoint(from, { x: 300, y: 40 }, 1);
    expect(end.x).toBeCloseTo(300, 5);
    expect(end.y).toBeCloseTo(40, 5);
    const middle = reachPoint(from, { x: 300, y: 0 }, 0.5);
    expect(Math.abs(middle.y)).toBeGreaterThan(5);
    expect(Math.abs(middle.y)).toBeLessThan(39);
  });

  it("scrolls to a place without ever passing it", () => {
    let spring = { at: 0, velocity: 0 };
    for (let frame = 0; frame < 120; frame += 1) {
      spring = springStep(spring, 500, 1 / 60);
      expect(spring.at).toBeLessThanOrEqual(500.5);
    }
    expect(spring.at).toBeCloseTo(500, 0);
  });

  it("moves a watched page only when the work leaves the calm band", () => {
    expect(bandScroll(100, 100 + 600 * 0.4, 600, 5_000)).toBe(100);
    const down = bandScroll(0, 900, 600, 5_000);
    expect(900 - down).toBeCloseTo(600 * BAND.bottom, 5);
    expect(bandScroll(2_000, 50, 600, 5_000)).toBe(0);
  });
});
