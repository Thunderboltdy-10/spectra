// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { spectraBus } from "../../events";
import { __resetFollowAi, disengageFollowAi, endFollowedRun, isFollowingAi, noteAiLocation } from "../follow-ai";
import { useWatch } from "../use-watch";

vi.mock("../../events", () => ({ spectraBus: { command: vi.fn(async () => ({ kind: "handled", value: undefined })), emit: vi.fn(), on: vi.fn(() => () => undefined) } }));

describe("Watch", () => {
  beforeEach(() => {
    __resetFollowAi();
    vi.mocked(spectraBus.command).mockClear();
  });

  it("starts, gives the page back at the person's own input, and picks the same task up again", () => {
    const { result } = renderHook(() => useWatch("run-1"));
    expect(result.current.label).toBe("Watch");
    act(() => result.current.toggle());
    expect(result.current.label).toBe("Stop watching");
    act(() => disengageFollowAi());
    expect(result.current).toMatchObject({ watching: false, label: "Back to Spectra" });
    act(() => result.current.toggle());
    expect(result.current.watching).toBe(true);
  });

  it("ends with its task, once its last change has been seen", () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useWatch("run-1"));
    act(() => result.current.toggle());
    act(() => {
      endFollowedRun("run-1");
      vi.advanceTimersByTime(3_000);
    });
    vi.useRealTimers();
    expect(isFollowingAi()).toBe(false);
    expect(result.current.label).toBe("Watch");
  });

  it("opens nothing for someone who is not watching", () => {
    noteAiLocation({ actorId: "run-1", artifactId: "essay" });
    expect(spectraBus.command).not.toHaveBeenCalled();
  });
});

describe("the end of a watched task", () => {
  it("stays until the last thing it opened has been written on screen", async () => {
    vi.useFakeTimers();
    __resetFollowAi();
    const { followAiActor } = await import("../follow-ai");
    const { rememberCommittedPerformance, forgetCommittedPerformance } = await import("../committed-performances");
    const performance = { v: 1, id: "op", runId: "run-1", operationId: "op", artifactId: "sheet", typeKey: "sheet", actor: { clientId: "ai", kind: "ai", name: "Spectra" }, regionIds: [], startAt: Date.now(), estimateMs: 1_000, seed: 1, tempo: 1, before: [], after: [{ path: "/content/a", value: 1 }] };
    expect(rememberCommittedPerformance(performance, Date.now())).toBeTruthy();
    followAiActor("run-1");
    noteAiLocation({ actorId: "run-1", artifactId: "sheet" });
    endFollowedRun("run-1");
    vi.advanceTimersByTime(4_000);
    expect(isFollowingAi()).toBe(true);
    forgetCommittedPerformance("op");
    vi.advanceTimersByTime(1_000);
    expect(isFollowingAi()).toBe(false);
    vi.useRealTimers();
  });
});
