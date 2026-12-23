// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useAgentRuntime } from "../ai/use-agent-runtime";

const provider = { state: "ready", models: [] };
const asked = vi.fn(async () => Response.json({ codex: provider, claude: provider }));
const visibility = (state: DocumentVisibilityState) => vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);

/** One tick of the page's own timer that arrives a minute after the last one. */
const lateTick = async () => {
  vi.setSystemTime(Date.now() + 60_000);
  await vi.advanceTimersByTimeAsync(15_000);
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", asked);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("asks again after the computer slept, and never from a hidden tab whose timers are only slow", async () => {
  visibility("visible");
  const { unmount } = renderHook(() => useAgentRuntime());
  await vi.advanceTimersByTimeAsync(0);
  expect(asked).toHaveBeenCalledTimes(1);

  visibility("hidden");
  for (let minute = 0; minute < 60; minute++) await lateTick();
  expect(asked).toHaveBeenCalledTimes(1);

  visibility("visible");
  document.dispatchEvent(new Event("visibilitychange"));
  await vi.advanceTimersByTimeAsync(0);
  expect(asked).toHaveBeenCalledTimes(2);

  await lateTick();
  expect(asked).toHaveBeenCalledTimes(3);
  unmount();
});
