import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ mutation: vi.fn() }));
vi.mock("@/lib/convex-server", () => ({ convexMutation: mocks.mutation }));

import { insideRunUsageLedger, recordProviderUsage, runUsageSnapshot, withRunUsageLedger } from "../ai/run-usage";
import { countedSideWork, mayUseAi } from "../ai/side-usage";

const call = () => recordProviderUsage({ prompt_tokens: 100, completion_tokens: 20 }, { model: "m" });
const reported = () => mocks.mutation.mock.calls.map(([name, args]) => [name, (args as { usage: { promptTokens: number } }).usage.promptTokens]);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.mutation.mockResolvedValue(null);
});

describe("model work outside a run", () => {
  it("is reported once, when it ends, also when it fails", async () => {
    const answer = await countedSideWork(async () => {
      call();
      call();
      expect(mocks.mutation).not.toHaveBeenCalled();
      return "done";
    });
    expect(answer).toBe("done");
    expect(reported()).toEqual([["aiCost:recordSideWork", 200]]);
    await expect(countedSideWork(async () => {
      call();
      throw new Error("no answer");
    })).rejects.toThrow("no answer");
    expect(reported()).toHaveLength(2);
  });

  it("reports nothing when no model was asked, and a failed report never costs the work", async () => {
    await countedSideWork(async () => null);
    expect(mocks.mutation).not.toHaveBeenCalled();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    mocks.mutation.mockRejectedValue(new Error("offline"));
    await expect(countedSideWork(async () => { call(); return 1; })).resolves.toBe(1);
  });

  it("is the run's own inside a run, unless it settles apart", async () => {
    await withRunUsageLedger(async () => {
      await countedSideWork(async () => call());
      expect(mocks.mutation).not.toHaveBeenCalled();
      expect(runUsageSnapshot()).toMatchObject({ providerCalls: 1 });
      await countedSideWork(async () => {
        expect(insideRunUsageLedger()).toBe(false);
        call();
      }, { apart: true });
      expect(reported()).toEqual([["aiCost:recordSideWork", 100]]);
      expect(runUsageSnapshot()).toMatchObject({ providerCalls: 1 });
    });
  });

  it("goes on when the allowance can't be read", async () => {
    mocks.mutation.mockRejectedValue(new Error("no such function"));
    expect(await mayUseAi()).toBe(true);
    mocks.mutation.mockResolvedValue(false);
    expect(await mayUseAi()).toBe(false);
  });
});
