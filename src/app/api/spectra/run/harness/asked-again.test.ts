import { describe, expect, it, vi } from "vitest";
import { askedAgain, wasAnswered } from "./io";

describe("a permission check with no answer", () => {
  it("is made again a few times, and then said to have had none", async () => {
    vi.useFakeTimers();
    const ask = vi.fn(async () => { throw new Error("fetch failed"); });
    const end = askedAgain(ask).catch((error: unknown) => error);
    await vi.runAllTimersAsync();
    expect(wasAnswered(await end)).toBe(false);
    expect(ask).toHaveBeenCalledTimes(3);
    vi.useRealTimers();
  });

  it("takes a real no at its word", async () => {
    const ask = vi.fn(async () => { throw new Error("Uncaught Error: AI_PERMISSION_REQUIRED: Ask the user first."); });
    await expect(askedAgain(ask)).rejects.toThrow("AI_PERMISSION_REQUIRED");
    expect(ask).toHaveBeenCalledTimes(1);
  });
});
