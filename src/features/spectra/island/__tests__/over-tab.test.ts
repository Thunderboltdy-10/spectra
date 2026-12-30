import { describe, expect, it } from "vitest";
import { overTab } from "../over-tab";

describe("a card over its tab", () => {
  const stage = { centre: 750, half: 500 };
  it("stands with its middle over the tab's", () => {
    expect(overTab({ x: 660, width: 200 }, 320, stage)).toBe(10);
    expect(overTab({ x: 500, width: 200 }, 320, stage)).toBe(-150);
  });
  it("never leaves the stage, however wide it is", () => {
    expect(overTab({ x: 1200, width: 100 }, 320, stage)).toBe(324);
    expect(overTab({ x: 1200, width: 100 }, 2000, stage)).toBe(0);
  });
});
