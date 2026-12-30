import { describe, expect, it } from "vitest";
import { newerFamilies, readFamilies, SHIPPED_FAMILIES } from "../model-families";
import { answerOrder, cheapest, choiceFor, choiceNamed, familyOf, modelFor, newestOffered, readChatModels, readChoice, readModelSettings, spentUntil, writeChoice, type OfferedModel } from "../models";
import { decideChange, moveBetween, moveReason, moveTitle, readMoves, type Able, type Change, type Side } from "../model-switch";

const CLAUDE: OfferedModel[] = [
  { id: "fable", label: "Fable 5.2" },
  { id: "opus", label: "Opus 5.6", recommended: true, levels: ["low", "medium", "high"] },
  { id: "claude-opus-5-5", label: "Opus 5.5" },
  { id: "sonnet", label: "Sonnet 5.6" },
  { id: "haiku", label: "Haiku 5.5" },
];
const CODEX: OfferedModel[] = [
  { id: "gpt-6.1-sol", label: "GPT-6.1-Sol" },
  { id: "gpt-6.2-sol", label: "GPT-6.2-Sol" },
  { id: "gpt-6-luna", label: "GPT-6-Luna" },
  { id: "gpt-daybreak-blue-latest", label: "Daybreak" },
];
const offers = { claude: CLAUDE, codex: CODEX };
const NOW = 1_000_000;

describe("a choice", () => {
  it.each(["spectra", "claude", "claude:opus", "claude/claude-opus-5-5", "codex:sol@high", "codex/gpt-6.2-sol"])("%s is read and written the same", (text) => {
    expect(writeChoice(readChoice(text)!)).toBe(text);
  });
  it.each(["", "gemini", "claude:", "claude/../x", "claude:opus/x", 5, null, "claude:opus@High"])("%s is none", (value) => expect(readChoice(value)).toBeNull());
  it("never says a model of Spectra AI", () => expect(writeChoice(readChoice("spectra/claude-haiku-5-5")!)).toBe("spectra"));
});

describe("which model it is", () => {
  it.each([
    ["claude", "claude-opus-5-6", "opus"], ["claude", "opus", "opus"], ["claude", "claude-haiku-4-5-20251001", "haiku"], ["claude", "opus[1m]", "opus"],
    ["codex", "gpt-6.2-sol", "sol"], ["codex", "gpt-5.5", "gpt"], ["codex", "gpt-5.4-mini", "mini"], ["codex", "gpt-5.3-codex-spark", "codex-spark"],
  ] as const)("%s %s is of %s", (maker, id, family) => expect(familyOf(maker, id)).toBe(family));

  it.each([
    ["claude:opus", "opus", "Opus 5.6"],
    ["claude", "opus", "Opus 5.6"],
    ["claude/claude-opus-5-5", "claude-opus-5-5", "Opus 5.5"],
    ["claude/claude-opus-4-8", "claude-opus-4-8", "Opus 4.8"],
    ["codex:sol", "gpt-6.2-sol", "GPT-6.2-Sol"],
    ["spectra", undefined, "Spectra AI"],
  ])("%s is %s", (choice, id, name) => expect(modelFor(readChoice(choice)!, offers)).toMatchObject({ ...(id ? { id } : {}), name }));

  it("always has a version, also before the program was asked", () => {
    for (const choice of ["claude:opus", "claude", "codex:sol", "codex:luna", "codex"]) expect(modelFor(readChoice(choice)!)!.name).toMatch(/\d/);
  });
  it("is none when the account doesn't have the family", () => expect(modelFor({ maker: "codex", family: "astra" }, offers)).toBeNull());
  it("follows a new version by itself, and a pinned one stays", () => {
    const newer = { claude: [{ id: "opus", label: "Opus 5.7" }] };
    expect(modelFor({ maker: "claude", family: "opus" }, newer)!.name).toBe("Opus 5.7");
    expect(modelFor({ maker: "claude", model: "claude-opus-5-6" }, newer)!.name).toBe("Opus 5.6");
  });
  it("shows a family the list doesn't know, last", () => expect(newestOffered("codex", CODEX).map((each) => each.family)).toEqual(["sol", "luna", "daybreak-blue-latest"]));
  it("takes the cheap one by the list", () => {
    expect(cheapest("claude", offers)).toEqual({ maker: "claude", family: "haiku" });
    expect(cheapest("codex")).toEqual({ maker: "codex", family: "luna" });
    expect(cheapest("codex", { codex: CODEX.slice(0, 2) })).toEqual({ maker: "codex", family: "sol" });
  });
});

describe("what was chosen", () => {
  it("reads what was saved before", () => {
    expect(readModelSettings({ runtime: "claude", claudeModel: "claude-opus-5-5", codexModel: "gpt-6.1-sol", runtimeThen: ["codex", "spectra"] })).toEqual({
      main: { maker: "claude", family: "opus" }, helpers: "same", simple: "cheapest", atLimit: [{ maker: "codex", family: "sol" }, { maker: "spectra" }],
    });
    expect(readModelSettings({})).toEqual({ main: { maker: "spectra" }, helpers: "same", simple: "cheapest", atLimit: [{ maker: "spectra" }] });
    expect(readModelSettings({ runtime: "claude", runtimeThen: [] }).atLimit).toEqual([]);
    expect(readChatModels({ runtime: { provider: "claude", model: "haiku" } })).toEqual({ main: { maker: "claude", family: "haiku" } });
  });
  it("lets the new choice win, field by field", () => {
    const settings = readModelSettings({ runtime: "codex", models: { main: "claude:opus", simple: "spectra", atLimit: [] } });
    expect(settings).toEqual({ main: { maker: "claude", family: "opus" }, helpers: "same", simple: { maker: "spectra" }, atLimit: [] });
  });
  it.each([
    ["main", {}, null, "claude:opus"],
    ["main", { main: "codex:sol" }, null, "codex:sol"],
    ["helper", {}, null, "claude:sonnet"],
    ["helper", { main: "codex:sol", helpers: "same" }, null, "codex:sol"],
    ["simple", {}, null, "claude:haiku"],
    ["simple", { main: "codex:sol" }, null, "codex:luna"],
    ["simple", { simple: "spectra" }, null, "spectra"],
    ["simple", { main: "spectra" }, null, "spectra"],
    ["helper", {}, "claude/claude-opus-5-5", "claude/claude-opus-5-5"],
  ] as const)("a %s with %j, asked %s, is %s", (role, chat, asked, is) => {
    const settings = readModelSettings({ models: { main: "claude:opus", helpers: "claude:sonnet" } });
    expect(writeChoice(choiceFor(role, settings, readChatModels({ models: chat }), readChoice(asked), offers))).toBe(is);
  });
  it.each([
    ["opus", "claude:opus"], ["@Opus", "claude:opus"], ["Opus 5.5", "claude/claude-opus-5-5"], ["opus 5.6", "claude/claude-opus-5-6"], ["GPT-6.2 Sol", "codex/gpt-6.2-sol"], ["luna", "codex:luna"],
    ["ChatGPT", "codex"], ["claude", "claude"], ["Spectra AI", "spectra"], ["codex:sol@high", "codex:sol@high"], ["a solution", null], ["", null],
  ])("%s means %s", (words, is) => {
    const choice = choiceNamed(words, offers);
    expect(choice && writeChoice(choice)).toBe(is);
  });
});

describe("a limit", () => {
  const settings = readModelSettings({ models: { atLimit: ["codex:sol", "spectra"] } });
  const order = (choice: string, standings: Parameters<typeof answerOrder>[0]["standings"] = {}, projects = false) => answerOrder({ choice: readChoice(choice)!, settings, standings, now: NOW, projects });
  const names = (of: ReturnType<typeof order>) => of.order.map((each) => each.model.name);

  it("goes down its own maker first, then by the person's order", () => {
    expect(names(order("claude:fable"))).toEqual(["Fable 5.2", "Opus 5.6", "Sonnet 5.6", "Haiku 5.5", "GPT-6.2 Sol", "GPT-6.1 Terra", "GPT-6 Luna", "Spectra AI"]);
  });
  it("has no Spectra AI for the files of a project", () => expect(names(order("claude:haiku", {}, true))).toEqual(["Haiku 5.5", "GPT-6.2 Sol", "GPT-6.1 Terra", "GPT-6 Luna"]));
  it("leaves out one family, or the whole maker", () => {
    const one = order("claude:fable", { claude: { windows: [{ span: "week", family: "fable", usedPercent: 100, resetsAt: NOW + 5 }] } });
    expect(names(one)[0]).toBe("Opus 5.6");
    expect(one.skipped).toMatchObject([{ model: { name: "Fable 5.2" }, until: NOW + 5 }]);
    expect(names(order("claude:fable", { claude: { spent: [{ until: NOW + 5 }] } }))[0]).toBe("GPT-6.2 Sol");
  });
  it("is over once its time has come", () => {
    expect(names(order("claude:fable", { claude: { spent: [{ until: NOW }], windows: [{ span: "session", usedPercent: 100, resetsAt: NOW - 1 }] } }))[0]).toBe("Fable 5.2");
    expect(spentUntil({ maker: "claude", family: "opus" }, { claude: { windows: [{ span: "session", usedPercent: 100 }] } }, NOW)).toBeNull();
  });
  it("says when what was chosen isn't there", () => expect(order("codex:astra", { codex: { models: CODEX } }).missing).toBe(true));
});

describe("the list of families", () => {
  const newer = { ...SHIPPED_FAMILIES, updatedAt: "2030-01-01T00:00:00Z" };
  it("takes a newer whole one and nothing else", () => {
    expect(newerFamilies(SHIPPED_FAMILIES, JSON.stringify(newer)).updatedAt).toBe(newer.updatedAt);
    expect(newerFamilies(newer, SHIPPED_FAMILIES)).toBe(newer);
    for (const bad of [null, "{", { ...newer, version: 2 }, { ...newer, makers: { claude: newer.makers.claude } }, { ...newer, makers: { ...newer.makers, claude: { ...newer.makers.claude, cheap: "tiny" } } }]) {
      expect(readFamilies(bad)).toBeNull();
      expect(newerFamilies(SHIPPED_FAMILIES, bad)).toBe(SHIPPED_FAMILIES);
    }
  });
});

describe("a change of who answers", () => {
  const all: Able = { keeps: true, model: true, level: true, projects: true };
  const opus: Side = { maker: "claude", model: "opus", level: "high", computer: "a" };
  const sol: Side = { maker: "codex", model: "gpt-6.2-sol", level: "high", computer: "a" };
  const spectra: Side = { maker: "spectra" };
  const rows: Array<[string, Parameters<typeof decideChange>[0], Change]> = [
    ["the first message", { last: null, own: null, next: opus, able: all }, { do: "go-on" }],
    ["nothing changed", { last: opus, own: opus, next: opus, able: all }, { do: "go-on" }],
    ["another level", { last: opus, own: opus, next: { ...opus, level: "low" }, able: all }, { do: "same-session", changed: ["level"] }],
    ["another model of the maker", { last: opus, own: opus, next: { ...opus, model: "haiku" }, able: all }, { do: "same-session", changed: ["model"] }],
    ["both", { last: opus, own: opus, next: { ...opus, model: "haiku", level: "low" }, able: all }, { do: "same-session", changed: ["model", "level"] }],
    ["a level it can't change while open", { last: opus, own: opus, next: { ...opus, level: "low" }, able: { ...all, level: false } }, { do: "restart", because: "level" }],
    ["a project opened", { last: opus, own: opus, next: { ...opus, project: "p" }, able: all }, { do: "restart", because: "project" }],
    ["another maker", { last: opus, own: null, next: sol, able: all }, { do: "handover", missed: false }],
    ["back to one that was here", { last: sol, own: opus, next: opus, able: all }, { do: "handover", missed: true }],
    ["back with another model", { last: sol, own: opus, next: { ...opus, model: "haiku" }, able: all }, { do: "handover", missed: true }],
    ["another computer", { last: opus, own: opus, next: { ...opus, computer: "b" }, able: all }, { do: "handover", missed: false }],
    ["a kept conversation that is gone", { last: opus, own: null, next: opus, able: all }, { do: "handover", missed: false }],
    ["one that keeps nothing itself", { last: spectra, own: spectra, next: spectra, able: { ...all, keeps: false } }, { do: "handover", missed: false }],
    ["Spectra AI in a project", { last: opus, own: null, next: { ...spectra, project: "p" }, able: { ...all, projects: false } }, { do: "no", say: "Spectra AI has no tools for the files of a project." }],
    ["one that can't be reached", { last: opus, own: opus, next: opus, able: all, away: "Away." }, { do: "no", say: "Away." }],
  ];
  it.each(rows)("%s", (_, input, change) => expect(decideChange(input)).toEqual(change));

  it("is said in one line that follows on", () => {
    const [a, b] = [{ maker: "claude" as const, name: "Opus 5.6", level: "high" }, { maker: "codex" as const, name: "GPT-6.2 Sol", level: "high" }];
    expect(moveBetween(null, a)).toBeNull();
    expect(moveBetween(a, a)).toBeNull();
    expect(moveTitle(moveBetween(a, b)!)).toBe("Opus 5.6 to GPT-6.2 Sol");
    expect(moveTitle(moveBetween(a, { ...a, level: "low" })!)).toBe("Opus 5.6, High to Low");
    const limit = moveBetween(a, b, "limit", { until: 5 })!;
    expect(moveReason(limit, () => "14:00")).toBe("Opus 5.6 is used up until 14:00.");
    expect(readMoves(JSON.parse(JSON.stringify([limit, { from: a }, null])))).toEqual([limit]);
  });
});
