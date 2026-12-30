import { describe, expect, it } from "vitest";
import { handoffImages, HANDOFF_IMAGES, preferencesForOrigin, preferencesForThread, type RunPreferences } from "@/app/api/spectra/run/harness/environment";
import { SHIPPED_FAMILIES } from "../../../../../../shared/model-families";
import { readChoice, readModelSettings } from "../../../../../../shared/models";

const known = { standings: {}, families: SHIPPED_FAMILIES };
const models = readModelSettings({ models: { main: "spectra", atLimit: ["claude:opus", "spectra"] } });
const account: RunPreferences = {
  permissions: { mode: "ask" } as unknown as RunPreferences["permissions"], prepareWork: true, models, known, thinking: {},
  runtime: { provider: "spectra", reasoning: "medium" },
};
const asked = (choice: string) => readChoice(choice)!;

describe("the model a conversation keeps", () => {
  it("wins over the account default, and is always one with its version", () => {
    const next = preferencesForThread(account, asked("claude:sonnet@high"), "person");
    expect(next.runtime.provider).toBe("claude");
    expect(next.runtime.model).toMatch(/sonnet/);
    expect(next.runtime.order?.map((who) => [who.maker, who.name, who.level])).toEqual([["claude", "Sonnet 5.6", "high"], ["claude", "Haiku 5.5", "medium"], ["spectra", "Spectra AI", "medium"]]);
    expect(next.runtime.reasoning).toBe("medium");
    expect(preferencesForThread(account, asked("codex/gpt-5.5"), "person").runtime.model).toBe("gpt-5.5");
  });

  it("goes back to Spectra without a model, and leaves a schedule on Spectra", () => {
    const back = preferencesForThread(preferencesForThread(account, asked("claude"), "person"), asked("spectra"), "person");
    expect(back.runtime.provider).toBe("spectra");
    expect(back.runtime.model).toBeUndefined();
    const scheduled = preferencesForThread(preferencesForOrigin(account, "schedule"), asked("claude"), "schedule");
    expect(scheduled.runtime.provider).toBe("spectra");
  });

  it("is the account default while the conversation has none", () => {
    expect(preferencesForThread(account, undefined, "person")).toBe(account);
  });
});

describe("a runtime taking a conversation over", () => {
  it("gets the newest earlier pictures again, up to 8 and 20 MB", () => {
    const many = Array.from({ length: 12 }, (_, index) => ({ id: `img-${index}`, name: `p${index}.png`, size: 1_000 }));
    expect(handoffImages(many).map((image) => image.id)).toEqual(many.slice(0, HANDOFF_IMAGES.count).map((image) => image.id));
    const big = [
      { id: "a", name: "a.png", size: 15 * 1024 * 1024 },
      { id: "b", name: "b.png", size: 8 * 1024 * 1024 },
      { id: "c", name: "c.png", size: 4 * 1024 * 1024 },
    ];
    // b would pass 20 MB, so it stays named for read_attachment and the smaller c still fits.
    expect(handoffImages(big).map((image) => image.id)).toEqual(["a", "c"]);
  });
});
