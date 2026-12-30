import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const read = async (order: string[]) => {
  const { readChoice } = await import("../../../../shared/models");
  return order.map((each) => readChoice(each)!);
};

/* What goes on when all of the main one's maker is used up. */
describe("When a limit is reached", () => {
  const rows = () => import("../settings/ui/model-rows");
  const labels = (limit: { options: Array<{ label: string }> }) => limit.options.map((option) => option.label);

  it("offers only the plans that are connected, in either order, and always Stop", async () => {
    const { atLimitOptions } = await rows();
    expect(labels(atLimitOptions("codex", ["claude", "codex"], []))).toEqual(["Claude, then Spectra AI", "Spectra AI, then Claude", "Claude", "Spectra AI", "Stop"]);
    expect(labels(atLimitOptions("claude", ["claude"], []))).toEqual(["Spectra AI", "Stop"]);
    expect(labels(atLimitOptions("spectra", ["claude"], []))).toEqual(["Claude", "Stop"]);
  });

  it("shows what was chosen, also Stop, and also after that plan stops being ready", async () => {
    const { atLimitOptions } = await rows();
    expect(atLimitOptions("codex", ["codex"], []).value).toBe("stop");
    const away = atLimitOptions("codex", ["codex"], await read(["claude:opus", "spectra"]));
    expect(away.options[0]).toEqual({ value: "claude,spectra", label: "Claude, then Spectra AI" });
    expect(away.value).toBe("claude,spectra");
  });

  it("keeps the model chosen of a maker, and the main one's maker for chats that are on another", async () => {
    const { atLimitFrom, atLimitOptions } = await rows();
    const before = await read(["claude:sonnet", "spectra"]);
    expect(atLimitFrom("spectra,claude", "codex", before)).toEqual(await read(["spectra", "claude:sonnet"]));
    expect(atLimitFrom("stop", "codex", before)).toEqual([]);
    // Main is Spectra AI and its own place in the order says nothing about itself.
    expect(atLimitOptions("spectra", ["claude"], await read(["spectra"])).value).toBe("stop");
    expect(atLimitFrom("claude", "spectra", await read(["spectra"]))).toEqual(await read(["claude", "spectra"]));
  });

  it("begins with Spectra AI, and an emptied order stays empty", async () => {
    const { spectraPreferencesSchema } = await import("../settings/schema/preferences");
    const { readModelSettings } = await import("../../../../shared/models");
    const parse = (ai?: unknown) => spectraPreferencesSchema.shape.ai.parse(ai);
    expect(readModelSettings(parse(undefined))).toEqual({ main: { maker: "spectra" }, helpers: "same", simple: "cheapest", atLimit: [{ maker: "spectra" }] });
    expect(parse(undefined).thinking).toBe("medium");
    expect(readModelSettings(parse({ models: { atLimit: [] } })).atLimit).toEqual([]);
    // One bad field never takes the others, or the rest of the settings, with it.
    expect(readModelSettings(parse({ models: { main: "claude:opus", helpers: 7, atLimit: "x" } }))).toMatchObject({ main: { maker: "claude", family: "opus" }, helpers: "same" });
  });
});
