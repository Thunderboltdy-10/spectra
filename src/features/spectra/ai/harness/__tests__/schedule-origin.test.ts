import { describe, expect, it } from "vitest";
import { preferencesForOrigin, type RunPreferences } from "@/app/api/spectra/run/harness/environment";

const chosen: RunPreferences = {
  permissions: { mode: "ask" } as unknown as RunPreferences["permissions"], prepareWork: true,
  runtime: { provider: "claude", model: "opus", reasoning: "high", then: ["claude", "codex", "spectra"], models: { claude: "opus" } },
};

describe("a run a schedule began", () => {
  it("starts on Spectra's model and keeps the person's other settings", () => {
    const next = preferencesForOrigin(chosen, "schedule");
    expect(next.runtime.provider).toBe("spectra");
    expect(next.runtime.model).toBeUndefined();
    expect(next.runtime.then).toEqual(["spectra"]);
    expect(next.runtime.reasoning).toBe("high");
    expect(next.permissions).toBe(chosen.permissions);
  });

  it("leaves a person's run on the runtime they chose", () => {
    expect(preferencesForOrigin(chosen, "person")).toBe(chosen);
    expect(preferencesForOrigin(chosen, undefined)).toBe(chosen);
  });
});
