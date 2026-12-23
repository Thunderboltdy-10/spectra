// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HANDS_OFF_MS, useHandsOff } from "../watch-from-chat";

beforeEach(() => void vi.useFakeTimers({ now: 1_000_000 }));
afterEach(() => void vi.useRealTimers());

it("shows a change made from the chat, unless the person is using the page", () => {
  const { result } = renderHook(() => useHandsOff(true));
  expect(result.current()).toBe(true);
  act(() => void window.dispatchEvent(new Event("wheel")));
  expect(result.current()).toBe(false);
  vi.advanceTimersByTime(HANDS_OFF_MS);
  expect(result.current()).toBe(true);
});

it("never moves the page in Spectra's own window", () => {
  expect(renderHook(() => useHandsOff(false)).result.current()).toBe(false);
});
