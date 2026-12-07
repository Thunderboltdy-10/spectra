import { describe, expect, it } from "vitest";
import { nextLookAfter } from "./place-synced";

describe("waiting for picked files to arrive", () => {
  it("looks again later each time, never more often than the first wait", () => {
    const waits = Array.from({ length: 10 }, (_, index) => nextLookAfter(index + 1));
    expect(waits[0]).toBe(2_500);
    for (let index = 1; index < waits.length; index += 1) expect(waits[index]).toBeGreaterThanOrEqual(waits[index - 1]!);
    expect(Math.max(...waits)).toBe(20_000);
    // Five minutes hold far fewer looks than a fixed 2.5 s pace (120).
    let spent = 0;
    let looks = 0;
    while (spent < 5 * 60_000) spent += nextLookAfter(++looks);
    expect(looks).toBeLessThan(25);
  });
});
