import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { planBars } from "../plan-left";

const kept = new Map<string, string>();
beforeEach(() => {
  kept.clear();
  vi.resetModules();
  vi.stubGlobal("localStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) });
});
afterEach(() => vi.unstubAllGlobals());

describe("what is left of a plan", () => {
  it("is a bar for each window the plan reports", () => {
    expect(planBars({ fiveHour: { usedPercent: 12.4, resetsAt: 5 }, weekly: { usedPercent: 60 } })).toEqual([{ key: "now", label: "Now", left: 88, until: 5 }, { key: "week", label: "Week", left: 40 }]);
    expect(planBars({ weekly: { usedPercent: 130 } })).toEqual([{ key: "week", label: "Week", left: 0 }]);
    expect(planBars(undefined)).toEqual([]);
  });

  it("goes by the week of the chosen family when that is fuller", () => {
    const usage = { weekly: { usedPercent: 40 }, windows: [{ span: "week" as const, family: "opus", usedPercent: 90 }] };
    expect(planBars(usage, "opus")).toMatchObject([{ left: 10 }]);
    expect(planBars(usage, "haiku")).toMatchObject([{ left: 60 }]);
  });
});

describe("the models a computer offered last", () => {
  const answer = (claude: object) => vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ codex: { state: "error", models: [] }, claude }) })));

  it("are there on the next page, before the computer is asked, and go when signed out", async () => {
    answer({ state: "ready", plan: "max", models: [{ id: "haiku", label: "Haiku 5.5" }] });
    await (await import("../use-agent-runtime")).recheckAgentRuntime();
    expect([...kept.values()].join()).not.toContain("max");
    vi.resetModules();
    const next = await import("../use-agent-runtime");
    expect(next.modelsBefore()).toEqual({ claude: [{ id: "haiku", label: "Haiku 5.5" }] });
    answer({ state: "signed-out", models: [] });
    await next.recheckAgentRuntime();
    expect(next.modelsBefore()).toEqual({});
  });

  it("are nothing when what was kept can't be read", async () => {
    kept.set("spectra:agent-models", "{");
    expect((await import("../use-agent-runtime")).modelsBefore()).toEqual({});
  });
});
