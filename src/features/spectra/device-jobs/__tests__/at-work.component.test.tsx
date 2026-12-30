// @vitest-environment jsdom

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const convex = vi.hoisted(() => ({ asked: [] as { name: string; args: Record<string, unknown> }[], stopped: undefined as (() => void) | undefined, taken: true }));
const job = vi.hoisted(() => ({ signal: undefined as AbortSignal | undefined, finish: undefined as ((answer: unknown) => void) | undefined, fail: undefined as ((error: Error) => void) | undefined }));

vi.mock("../../../../../convex/_generated/api", () => ({
  api: { deviceJobs: Object.fromEntries(["open", "take", "still", "mine", "answer", "letGo", "places"].map((name) => [name, name])) },
}));
vi.mock("convex/react", () => {
  const client = {
    mutation: async (name: string, args: Record<string, unknown>) => {
      convex.asked.push({ name, args });
      if (name === "take") return convex.taken ? { id: args.id, kind: "python", title: "Adding up", input: {}, files: [], turn: 1, until: Date.now() + 100_000 } : null;
      return name === "still" ? true : null;
    },
    watchQuery: () => ({ onUpdate: (heard: () => void) => ((convex.stopped = heard), () => undefined), localQueryResult: () => false }),
  };
  const open = [{ id: "job1", turn: 0, kind: "python" }];
  return { useConvex: () => client, useConvexAuth: () => ({ isAuthenticated: true }), useQuery: () => open };
});
vi.mock("../kinds", () => ({
  NotOnThisDevice: class NotOnThisDevice extends Error {},
  DEVICE_JOB_HANDLERS: {
    python: async () => ({ signal }: { signal: AbortSignal }) => {
      job.signal = signal;
      return new Promise((resolve, reject) => {
        job.finish = (answer) => resolve({ answer });
        job.fail = reject;
        signal.addEventListener("abort", () => reject(signal.reason));
      });
    },
  },
}));

import { DeviceJobsMount } from "../at-work";

const said = (name: string) => convex.asked.filter((one) => one.name === name);
const settle = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

async function begin() {
  render(<DeviceJobsMount />);
  await settle(1000);
}

describe("a page doing a job for a run", () => {
  const released = vi.fn(async (..._sent: [string, RequestInit]) => new Response());
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", released);
    convex.asked = [];
    convex.taken = true;
    job.signal = undefined;
    released.mockClear();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("answers once, with what came out", async () => {
    await begin();
    job.finish!({ stdout: "2" });
    await settle();
    expect(said("take")).toHaveLength(1);
    expect(said("answer")).toHaveLength(1);
    expect(said("answer")[0]!.args).toMatchObject({ id: "job1", turn: 1, answer: JSON.stringify({ stdout: "2" }) });
  });

  it("says why when it didn't work", async () => {
    await begin();
    job.fail!(new Error("The sheet couldn't be read."));
    await settle();
    expect(said("answer")[0]!.args).toMatchObject({ error: "The sheet couldn't be read." });
  });

  it("hands the job on when the page closes, and answers nothing", async () => {
    await begin();
    window.dispatchEvent(new Event("pagehide"));
    await settle(1000);
    expect(job.signal!.aborted).toBe(true);
    expect(released).toHaveBeenCalledTimes(1);
    const [address, sent] = released.mock.calls[0]!;
    expect(address).toBe("/api/spectra/device-jobs");
    expect(sent.keepalive).toBe(true);
    expect(JSON.parse(String(sent.body))).toMatchObject({ id: "job1", turn: 1 });
    expect(said("answer")).toHaveLength(0);
  });

  it("stops without a word when the run stops it", async () => {
    await begin();
    convex.stopped!();
    await settle();
    expect(job.signal!.aborted).toBe(true);
    expect(said("answer")).toHaveLength(0);
  });

  it("says so when it took too long", async () => {
    await begin();
    await settle(300_000);
    expect(said("answer")).toHaveLength(1);
    expect(said("answer")[0]!.args.error).toMatch(/too long/);
  });

  it("does nothing when another page took it first", async () => {
    convex.taken = false;
    await begin();
    expect(job.signal).toBeUndefined();
    expect(said("answer")).toHaveLength(0);
  });
});
