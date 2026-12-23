// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { follow, followWait } from "../follow";

const seen = (state: "visible" | "hidden") => {
  Object.defineProperty(document, "visibilityState", { configurable: true, value: state });
  document.dispatchEvent(new Event("visibilitychange"));
};
beforeEach(() => {
  vi.useFakeTimers();
  seen("visible");
});
afterEach(() => vi.useRealTimers());

it("is quick at first and slows down for something that never ends", () => {
  expect(followWait(0, { every: 3_000 })).toBe(3_000);
  expect(followWait(119_000, { every: 3_000 })).toBe(3_000);
  expect(followWait(180_000, { every: 3_000 })).toBe(6_000);
  expect(followWait(24 * 3_600_000, { every: 3_000 })).toBe(30_000);
});

it("rests while the page is hidden, looks at once on return, and stops", async () => {
  const look = vi.fn(async () => undefined);
  const stop = follow(look, { every: 3_000 });
  await vi.advanceTimersByTimeAsync(9_100);
  expect(look).toHaveBeenCalledTimes(3);
  seen("hidden");
  await vi.advanceTimersByTimeAsync(600_000);
  expect(look).toHaveBeenCalledTimes(3);
  seen("visible");
  await vi.advanceTimersByTimeAsync(0);
  expect(look).toHaveBeenCalledTimes(4);
  stop();
  await vi.advanceTimersByTimeAsync(600_000);
  expect(look).toHaveBeenCalledTimes(4);
});

it("keeps going after a look that failed", async () => {
  const look = vi.fn(async () => { throw new Error("no"); });
  const stop = follow(look, { every: 1_000 });
  await vi.advanceTimersByTimeAsync(3_100);
  expect(look).toHaveBeenCalledTimes(3);
  stop();
});
