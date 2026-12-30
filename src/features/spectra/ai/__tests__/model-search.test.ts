import { describe, expect, it } from "vitest";
import { SHIPPED_FAMILIES } from "../../../../../shared/model-families";
import { modelFor, type Maker, type Offers } from "../../../../../shared/models";
import { nearly, searchModels } from "../model-search";
import { offeredLevels, reachedLevel } from "../thinking-levels";

const LEVELS = ["low", "medium", "high"];
const offers: Offers = {
  claude: [{ id: "opus", label: "Opus 5.6", levels: [...LEVELS, "xhigh", "max"] }, { id: "claude-opus-5-5", label: "Opus 5.5", levels: LEVELS }, { id: "sonnet", label: "Sonnet 5.6", levels: LEVELS }, { id: "haiku", label: "Haiku 5.5", levels: LEVELS }],
  codex: [{ id: "gpt-6.3-astra", label: "GPT-6.3 Astra", levels: LEVELS }, { id: "gpt-6-luna", label: "GPT-6 Luna", levels: LEVELS }],
};
const search = (query: string, more: { away?: Maker; code?: boolean; now?: Maker } = {}) =>
  searchModels(query, { offers, families: SHIPPED_FAMILIES, ready: (maker) => maker !== more.away, modelOf: (maker, id) => modelFor({ maker, model: id }, offers), ...more });
const names = (query: string, more?: Parameters<typeof search>[1]) => search(query, more).map((model) => model.name);

describe("finding a model", () => {
  it("goes by its name, its version and who makes it", () => {
    expect(names("opus")).toEqual(["Opus 5.6", "Opus 5.5"]);
    expect(names("opus 5.5")).toEqual(["Opus 5.5"]);
    expect(names("5.5")).toEqual(["Haiku 5.5", "Opus 5.5"]);
    expect(names("anthropic")).toEqual(["Opus 5.6", "Sonnet 5.6", "Haiku 5.5", "Opus 5.5"]);
    expect(names("OpenAI")).toEqual(["GPT-6.3 Astra", "GPT-6 Luna"]);
    expect(names("gpt-6.3")).toEqual(["GPT-6.3 Astra"]);
    expect(names("spec")).toEqual(["Spectra AI"]);
  });

  it("goes by what it is good for", () => {
    expect(names("cheapest claude")).toEqual(["Haiku 5.5"]);
    expect(names("cheap", { now: "codex" })).toEqual(["GPT-6 Luna", "Haiku 5.5"]);
  });

  it("takes how hard it should think with it, as far as is offered there", () => {
    expect(search("sonnet high")[0]).toMatchObject({ name: "Sonnet 5.6", level: "high" });
    expect(search("opus extra high")[0]).toMatchObject({ level: "high" });
    expect(search("opus xhigh", { code: true })[0]).toMatchObject({ level: "xhigh" });
    expect(search("opus max", { code: true })[0]).toMatchObject({ level: "xhigh" });
    expect(search("opus")[0]).not.toHaveProperty("level");
  });

  it("forgives a slip, and only when nothing else fits", () => {
    expect(names("sonet")).toEqual(["Sonnet 5.6"]);
    expect(names("hakiu")).toEqual(["Haiku 5.5"]);
    expect(names("gemini")).toEqual([]);
    expect(nearly("opus", "opal")).toBe(false);
  });

  it("offers to connect a plan that isn't here, once", () => {
    expect(search("sonnet", { away: "claude" })).toEqual([{ maker: "claude", name: "Claude", connect: true }]);
    expect(search("anthropic", { away: "claude" })).toHaveLength(1);
  });
});

describe("the levels a menu offers", () => {
  const all = ["low", "medium", "high", "xhigh", "max"];
  it("end at High in a chat and at Extra high in code", () => {
    expect(offeredLevels(all, "medium")).toEqual(LEVELS);
    expect(offeredLevels(all, "medium", true)).toEqual([...LEVELS, "xhigh"]);
    expect(reachedLevel("low", ["medium", "high"])).toBe("medium");
  });
  it("still show a higher one that holds", () => {
    expect(offeredLevels(all, "max")).toEqual([...LEVELS, "max"]);
  });
});
