import { describe, expect, it } from "vitest";
import { openRetryDelay } from "../work-moves";

describe("a page moving works looks again at open ones", () => {
  it("waits longer each time, then stops", () => {
    const waits: number[] = [];
    for (let attempt = 0; ; attempt += 1) {
      const wait = openRetryDelay(attempt);
      if (wait === null) break;
      waits.push(wait);
    }
    expect(waits.length).toBeGreaterThan(0);
    expect(waits.length).toBeLessThanOrEqual(10);
    for (let at = 1; at < waits.length; at += 1) expect(waits[at]).toBeGreaterThanOrEqual(waits[at - 1]!);
    expect(Math.max(...waits)).toBeLessThanOrEqual(30 * 60_000);
  });
});
