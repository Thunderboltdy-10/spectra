import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { waitForHumanRegions } from "@/features/spectra/ai/yjs-artifact-operation";

const region = "block:one";

function room() {
  const states = new Map<number, Record<string, unknown>>();
  const listeners = new Set<() => void>();
  const act = (offset: number | null) => {
    states.set(1, { user: { interactionState: { actor: { kind: "human" }, act: { kind: offset === null ? "idle" : "caret", at: offset }, lifecycle: "active", heldRegionIds: [region] } } });
    listeners.forEach((listener) => listener());
  };
  const provider = {
    awareness: { getStates: () => states },
    subscribeState: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); },
  } as unknown as Parameters<typeof waitForHumanRegions>[0]["provider"];
  return { act, provider };
}

function waiting(provider: Parameters<typeof waitForHumanRegions>[0]["provider"], typedLive: boolean) {
  const state = { done: false };
  void waitForHumanRegions({ provider, typedLive, plan: { regions: [{ regionId: region, overlapDomains: [region] }] } }).then(() => { state.done = true; });
  return state;
}

describe("the AI waiting for people in the same place", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("goes ahead once a caret in shared text rests", async () => {
    const { act, provider } = room();
    act(3);
    const wait = waiting(provider, true);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(wait.done).toBe(false);
    await vi.advanceTimersByTimeAsync(300);
    expect(wait.done).toBe(true);
  });

  it("waits a few seconds at most for someone who never stops typing", async () => {
    const { act, provider } = room();
    act(0);
    const wait = waiting(provider, true);
    for (let typed = 1; typed <= 19; typed += 1) { await vi.advanceTimersByTimeAsync(200); act(typed); }
    expect(wait.done).toBe(false);
    await vi.advanceTimersByTimeAsync(300);
    expect(wait.done).toBe(true);
  });

  it("waits for a draft that isn't shared yet until it lands", async () => {
    const { act, provider } = room();
    act(3);
    const wait = waiting(provider, false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(wait.done).toBe(false);
    act(null);
    await vi.advanceTimersByTimeAsync(1_300);
    expect(wait.done).toBe(true);
  });
});
