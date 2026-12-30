import { describe, expect, it } from "vitest";
import { readProgram } from "../program-answers";
import { saidWindows } from "../../../../../../shared/plan-windows";

const update = { is: "behind", version: "2.1.352", newest: "2.1.358", came: "maker", why: null, can: true, lookedAt: 5 };

describe("what Spectra for desktop keeps of Codex and Claude Code", () => {
  it("reads Claude Code as it says it", () => {
    const said = readProgram({
      provider: "claude", is: "ready", account: { subscriptionType: "Claude Max", apiProvider: "firstParty" }, limitsAt: 9, update,
      models: [{ value: "default", resolvedModel: "claude-opus-5-6", displayName: "Default (recommended)" }, { value: "opus", resolvedModel: "claude-opus-5-6", displayName: "Opus 5.6", supportedEffortLevels: ["low", "high"] }],
      limits: { five_hour: { utilization: 65, resets_at: "2026-12-29T19:20:00+00:00" }, seven_day: { utilization: 31, resets_at: 1_798_858_800 }, seven_day_opus: { utilization: 80, resets_at: null }, seven_day_sonnet: null },
    });
    expect(said).toMatchObject({ provider: "claude", status: { state: "ready", plan: "max", version: "2.1.352", usageAt: 9, update: { is: "behind", newest: "2.1.358", came: "maker", can: true } } });
    expect(said?.status.apiKey).toBeUndefined();
    expect(said?.status.update).not.toHaveProperty("why");
    expect(said?.status.models).toEqual([{ id: "opus", label: "Opus 5.6", levels: ["low", "high"], recommended: true }]);
    expect(said?.status.usage).toEqual({
      fiveHour: { usedPercent: 65, resetsAt: Date.parse("2026-12-29T19:20:00Z") },
      weekly: { usedPercent: 31, resetsAt: 1_798_858_800_000 },
      windows: [
        { span: "session", usedPercent: 65, resetsAt: Date.parse("2026-12-29T19:20:00Z") },
        { span: "week", usedPercent: 31, resetsAt: 1_798_858_800_000 },
        { span: "week", family: "opus", usedPercent: 80 },
      ],
    });
  });

  it("reads Codex, and a key has nothing left to show", () => {
    const codex = { provider: "codex", is: "ready", models: [{ id: "gpt-6-luna", displayName: "GPT-6-Luna", isDefault: true }, { id: "gpt-5-luna", displayName: "GPT-5-Luna" }, { id: "x", hidden: true }], update: { ...update, is: "failed", why: "No room." } };
    const plan = readProgram({ ...codex, account: { type: "chatgpt", planType: "plus" }, limits: { primary: { usedPercent: 14, windowDurationMins: 300, resetsAt: 1_800_000_000 } } });
    expect(plan?.status).toMatchObject({ plan: "plus", usage: { fiveHour: { usedPercent: 14, resetsAt: 1_800_000_000_000 } }, update: { is: "failed", why: "No room." } });
    expect(plan?.status.models).toEqual([{ id: "gpt-6-luna", label: "GPT-6-Luna", recommended: true }]);
    const key = readProgram({ ...codex, account: { type: "apiKey" }, limits: { primary: { usedPercent: 14, windowDurationMins: 300 } } });
    expect(key?.status.apiKey).toBe(true);
    expect(key?.status.usage).toBeUndefined();
  });

  it("says who isn't ready, and is not fooled by what it doesn't know", () => {
    expect(readProgram({ provider: "claude", is: "signed-out", update })?.status).toMatchObject({ state: "signed-out", models: [], version: "2.1.352" });
    expect(readProgram({ provider: "claude", is: "something-new" })?.status.state).toBe("error");
    expect(readProgram({ provider: "gemini", is: "ready" })).toBeNull();
    expect(readProgram(null)).toBeNull();
  });

  it("reads what a conversation at work hears", () => {
    expect(saidWindows("claude", { status: "allowed", rateLimitType: "five_hour", utilization: 0.42, resetsAt: 1_800_000_000 })).toEqual([{ span: "session", usedPercent: 42, resetsAt: 1_800_000_000_000 }]);
    expect(saidWindows("claude", { rateLimitType: "seven_day_opus", utilization: 0.9 })).toEqual([{ span: "week", family: "opus", usedPercent: 90 }]);
    expect(saidWindows("claude", { rateLimitType: "overage", utilization: 1 })).toEqual([]);
    expect(saidWindows("claude", { rateLimitType: "five_hour" })).toEqual([]);
    expect(saidWindows("codex", { primary: null, secondary: { usedPercent: 7, windowDurationMins: 10_080 } })).toEqual([{ span: "week", usedPercent: 7 }]);
  });
});
