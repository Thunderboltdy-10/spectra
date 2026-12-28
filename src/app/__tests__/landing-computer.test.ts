import { describe, expect, it } from "vitest";
import { osFor } from "../landing/work/outside/os";

const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15";

describe("the computer the desktop page is drawn for", () => {
  it("is the one they are on, and Windows anywhere else", () => {
    expect(osFor(undefined, MAC)).toBe("mac");
    expect(osFor(undefined, WINDOWS)).toBe("windows");
    expect(osFor(undefined, IPHONE)).toBe("windows");
  });

  it("is the one they picked, wherever they are, unless that is not one of the two", () => {
    expect(osFor("windows", MAC)).toBe("windows");
    expect(osFor("mac", WINDOWS)).toBe("mac");
    expect(osFor("amiga", WINDOWS)).toBe("windows");
  });
});
