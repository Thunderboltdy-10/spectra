import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pacer } from "./pace";

/* How fast a provider is asked: at its usual pace, slower once it says so, and back up by itself. */

describe("pacing a provider", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("spaces the calls of one connection and leaves another alone", async () => {
    const pace = pacer(100);
    const at: string[] = [];
    const start = Date.now();
    const call = (key: string) => pace.turn(key).then(() => at.push(`${key}@${Date.now() - start}`));
    void call("a");
    void call("a");
    void call("a");
    void call("b");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(at.sort()).toEqual(["a@0", "a@100", "a@200", "b@0"]);
  });

  it("slows down when told and eases back to its usual pace, never past it", () => {
    const pace = pacer(25);
    pace.slowed("a", 0);
    expect(pace.gap("a")).toBe(100);
    for (let n = 0; n < 20; n += 1) pace.slowed("a", 0);
    expect(pace.gap("a")).toBe(3_000);
    for (let n = 0; n < 200; n += 1) pace.eased("a");
    expect(pace.gap("a")).toBe(25);
  });
});
