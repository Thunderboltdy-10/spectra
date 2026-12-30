import { describe, expect, it } from "vitest";
import { inOrder, thinkingKey, thinkingLabel, thinkingLevel } from "../ai/thinking-levels";

describe("how hard a model thinks", () => {
  const ai = { thinking: "medium", thinkingFor: { "claude:opus": "max", "codex:gpt-9": "low", spectra: "high" } };
  it("is remembered for each model, and the general one holds for the rest", () => {
    expect(thinkingLevel(ai, "claude", "opus")).toBe("max");
    expect(thinkingLevel(ai, "claude", "haiku")).toBe("medium");
    expect(thinkingLevel(ai, "codex", "gpt-9")).toBe("low");
    expect(thinkingLevel(ai, "spectra")).toBe("high");
    expect(thinkingLevel({}, "claude")).toBe("medium");
  });
  it("knows a model by its short name and its full one", () => {
    expect(thinkingKey("claude", "claude-opus-5-6")).toBe(thinkingKey("claude", "opus"));
    expect(thinkingLevel(ai, "claude", "claude-opus-5-6")).toBe("max");
  });
  it("never asks for a level the model doesn't have", () => {
    expect(thinkingLevel(ai, "claude", "opus", ["low", "medium", "high"])).toBe("high");
    expect(thinkingLevel({ thinking: "low" }, "codex", "x", ["medium", "high"])).toBe("medium");
    expect(thinkingLevel({ thinkingFor: { spectra: "max" } }, "spectra")).toBe("high");
  });
  it("lists them lowest first, in words", () => {
    expect(inOrder(["max", "low", "xhigh", "medium", "high", "low"])).toEqual(["low", "medium", "high", "xhigh", "max"]);
    expect(["low", "xhigh", "max"].map(thinkingLabel)).toEqual(["Low", "Extra high", "Max"]);
  });
});
