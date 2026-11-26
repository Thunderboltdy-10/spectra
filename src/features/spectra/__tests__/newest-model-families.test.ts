import { describe, expect, it } from "vitest";
import { newestClaudeModels, newestInEachFamily } from "../ai/harness/subscription-runtime";

describe("model menus", () => {
  it("show only the newest model of each family, in the order given", () => {
    const listed = [
      "gpt-6.1-sol",
      "gpt-6-astra",
      "gpt-6.1-terra",
      "gpt-6-sol",
      "gpt-6-luna",
      "gpt-5.6-sol",
      "gpt-5.6-terra",
      "gpt-5.6-luna",
    ].map((id) => ({ id }));
    expect(newestInEachFamily(listed).map((model) => model.id)).toEqual(["gpt-6.1-sol", "gpt-6-astra", "gpt-6.1-terra", "gpt-6-luna"]);
  });

  it("keeps a newer model listed after an older one, and names without numbers", () => {
    const listed = ["gpt-5.6-mini", "opus", "gpt-5.10-mini", "claude-fable-5-1"].map((id) => ({ id }));
    expect(newestInEachFamily(listed).map((model) => model.id)).toEqual(["opus", "gpt-5.10-mini", "claude-fable-5-1"]);
  });
});

describe("Claude Code's models", () => {
  it("gives each family's newest with its number, by alias while that is the newest", () => {
    expect(
      newestClaudeModels([
        { value: "default", displayName: "Default (recommended)" },
        { value: "claude-fable-5-2", displayName: "Fable 5.2" },
        { value: "claude-opus-5-5", displayName: "Opus 5.5" },
        { value: "opus", displayName: "Opus 5.5" },
        { value: "haiku", displayName: "Haiku 5.5" },
        { value: "fable", displayName: "Fable 5.1" },
        { value: "claude-opus-4-8", displayName: "Opus 4.8" },
      ]),
    ).toEqual([
      { id: "claude-fable-5-2", label: "Fable 5.2" },
      { id: "opus", label: "Opus 5.5" },
      { id: "haiku", label: "Haiku 5.5" },
    ]);
    expect(newestClaudeModels(undefined)).toEqual([]);
  });
});
