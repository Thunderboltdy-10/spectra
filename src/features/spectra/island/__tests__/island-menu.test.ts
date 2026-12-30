import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { agentGroups, type AgentChoice } from "../island-menu";
import { countIslandSend, islandSends, TIP_AFTER } from "../sends";

const agents = [
  { agentId: "a", title: "Economics IA marker", summary: "Marks an Internal Assessment" },
  { agentId: "b", title: "Marker", summary: "Marks a student's answer", builtin: true },
  { agentId: "c", title: "Memory", summary: "Keeps what matters", builtin: true },
] as AgentChoice[];

describe("the agents in the island's menu", () => {
  it("are Auto, then the person's own, then Spectra's", () => {
    const { auto, theirs, own } = agentGroups(agents, "");
    expect([auto, theirs.map((item) => item.agentId), own.map((item) => item.agentId)]).toEqual([true, ["a"], ["b", "c"]]);
  });

  it("are found by every word, in the name or what they do", () => {
    const { auto, theirs, own } = agentGroups(agents, " MARK  assess ");
    expect([auto, theirs.length, own.length]).toEqual([false, 1, 0]);
    expect(agentGroups(agents, "auto").auto).toBe(true);
  });
});

describe("the tip about the icon", () => {
  beforeEach(() => {
    const kept = new Map<string, string>();
    vi.stubGlobal("window", { localStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) } });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("comes with the third message, and counting ends there", () => {
    expect([1, 2, 3, 4].map(() => countIslandSend())).toEqual([1, 2, TIP_AFTER, TIP_AFTER]);
    expect(islandSends()).toBe(3);
  });

  it("waits where nothing is kept", () => {
    vi.stubGlobal("window", { get localStorage(): Storage { throw new Error("closed"); } });
    expect(islandSends()).toBe(0);
    expect(countIslandSend()).toBe(1);
  });
});
