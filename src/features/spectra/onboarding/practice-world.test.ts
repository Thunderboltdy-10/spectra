// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSpectraThreads, keptSpectraThreads } from "../data/api";
import { cachedThread, readThread } from "../data/thread-cache";
import { spectraBus } from "../events";
import { PracticeWorld, practiceRead, startPractice } from "./practice-world";

const own = { threads: [{ _id: "own", title: "My essay" }], hasMore: false, nextCursor: null };

describe("what Setup practises with", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    window.localStorage.clear();
    vi.stubGlobal("fetch", vi.fn(async (input: string) => new Response(JSON.stringify(String(input).includes("action=threads") ? own : { runTabs: [] }), { headers: { "content-type": "application/json" } })));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("leaves no list or thread behind, however soon the lists are read again", async () => {
    const stop = startPractice();
    // The story's own (empty) list, not the person's.
    expect((await getSpectraThreads({ brief: true })).threads).toEqual([]);
    expect(keptSpectraThreads({ brief: true })).toBeNull();
    let after: Promise<{ threads: { _id: string }[] }> | null = null;
    const off = spectraBus.on("threads.changed", () => { after = getSpectraThreads({ brief: true }); });
    stop();
    off();
    expect((await after!)!.threads.map((thread) => thread._id)).toEqual(["own"]);
    expect(keptSpectraThreads({ brief: true })?.threads[0]?._id).toBe("own");
  });

  it("has its threads read once the island has been shown", async () => {
    const world = new PracticeWorld();
    const run = world.answer(new URL("http://x/api/spectra/run"), "POST", { action: "run", prompt: "Help me start my essay" }, null)!;
    const reading = run.text();
    await vi.advanceTimersByTimeAsync(60_000);
    await reading;
    const tabs = async () => (await world.answer(new URL("http://x/api/spectra?action=runTabs"), "GET", null, null)!.json()).runTabs as { runId: string; seenRunId?: string }[];
    const [before] = await tabs();
    expect(before!.seenRunId).toBeUndefined();
    world.readAll();
    expect((await tabs())[0]!.seenRunId).toBe(before!.runId);
    practiceRead();
  });

  it("forgets a practised thread it had read", async () => {
    const stop = startPractice();
    await readThread("practice-nothing").catch(() => undefined);
    stop();
    expect(cachedThread("practice-nothing")).toBeNull();
  });
});
