import { describe, expect, it } from "vitest";
import { costMicros, priceKey, savedMicros } from "../ai-price";
import { computerHours, dollars, HOUR, dayStart, modelName, modelTitle, pointsOf, providerOf, shortCount, summariseUsage, tonesFor, usageByProject, type UsageHour } from "../code-usage";

const now = new Date(2026, 11, 29, 15, 30).getTime();
const at = (days: number, hour: number) => Math.floor((dayStart(now, days) + hour * HOUR) / HOUR);
const row = (hour: number, more: Partial<UsageHour> = {}): UsageHour => ({ hour, provider: "claude", model: "claude/claude-opus-5-6", input: 100, cachedInput: 1_000, output: 10, reasoning: 4, ...more });
const prices = { "claude-opus-5-6": { input: 5, cachedInput: 0.5, output: 25 } };

describe("the usage on the Code page", () => {
  it("has a point for every hour of a day and every day of a longer stretch, today's last", () => {
    expect(pointsOf("day", now)).toHaveLength(24);
    expect(pointsOf("day", now).at(-1)).toBe(Math.floor(now / HOUR) * HOUR);
    for (const [span, days] of [["week", 7], ["month", 30], ["quarter", 90]] as const) {
      const points = pointsOf(span, now);
      expect(points).toHaveLength(days);
      expect(points.at(-1)).toBe(dayStart(now));
      // Each begins at midnight on this clock, also across a clock change.
      expect(points.every((point) => new Date(point).getHours() === 0)).toBe(true);
    }
  });

  it("adds up only what is in the stretch, on the person's own days", () => {
    const hours = [row(at(0, 1)), row(at(0, 2)), row(at(-6, 23)), row(at(-7, 23)), row(at(0, 3), { provider: "codex", model: "codex/gpt-6.3-astra" })];
    const week = summariseUsage(hours, prices, "week", now);
    expect(week.totals).toMatchObject({ input: 400, cachedInput: 4_000, output: 40, tokens: 4_440 });
    expect(week.points.at(-1)!.by.claude.tokens).toBe(2 * 1_110);
    expect(week.points[0]!.by.claude.tokens).toBe(1_110);
    expect(week.providers.map((one) => one.provider)).toEqual(["claude", "codex"]);
    // A model without a price has its tokens and no price, and the whole says so.
    expect(week.models[0]).toMatchObject({ model: "claude-opus-5-6", tokens: 3_330 });
    expect(week.models[1]).toMatchObject({ model: "gpt-6.3-astra", micros: null });
    expect(week.unpriced).toBe(true);
    expect(week.totals.micros).toBe(3 * costMicros(row(0), prices["claude-opus-5-6"]));
  });

  it("knows whose a model is and what the cache saved", () => {
    expect(providerOf("own_subscription", "claude/claude-haiku-5-5")).toBe("claude");
    expect(providerOf("own_subscription", "codex/default")).toBe("codex");
    expect(providerOf("spectra", "anthropic/claude-sonnet-5.6")).toBe("spectra");
    expect(modelName("codex/gpt-6.3-astra")).toBe("gpt-6.3-astra");
    expect(priceKey("claude-opus-5-6[1m]")).toBe("claude-opus-5-6");
    expect(savedMicros({ input: 100, cachedInput: 1_000, output: 0, reasoning: 0, cacheWrite: 80 }, { input: 5, cachedInput: 0.5, output: 25 })).toBe(4_500 - 100);
  });

  it("writes counts and money the way they are read", () => {
    expect([0, 999, 1_000, 21_140, 999_960, 60_700_000, 7_790_000_000].map(shortCount)).toEqual(["0", "999", "1K", "21.1K", "1M", "60.7M", "7.79B"]);
    expect([0, 4_000, 1_660_000, 3_456_460_000].map((micros) => dollars(micros))).toEqual(["$0.00", "under $0.01", "$1.66", "$3,456.46"]);
    expect(dollars(3_456_460_000, { round: true })).toBe("$3,456");
  });

  it("gives each project its own part of every bar, and the rest one together", () => {
    const owner = (one: UsageHour) => (one.project ? { key: one.project, name: one.project.toUpperCase() } : null);
    const hours = [row(at(0, 1), { project: "a" }), row(at(0, 7), { project: "b" }), row(at(0, 8), { project: "b" }), row(at(-1, 23)), row(at(-9, 1), { project: "c" })];
    const week = usageByProject(hours, prices, "week", now, owner);
    // Quarters of days, none of them still to come.
    expect(week.starts).toHaveLength(27);
    expect(new Date(week.starts.at(-1)!).getHours()).toBe(12);
    expect(week.series.map((one) => [one.owner?.name ?? null, one.tokens])).toEqual([["B", 2_220], ["A", 1_110], [null, 1_110]]);
    expect(week.bars.at(-3)!.map((one) => one.tokens)).toEqual([0, 1_110, 0]);
    expect(week.bars.at(-2)!.map((one) => one.tokens)).toEqual([2_220, 0, 0]);
    expect(week.bars.at(-4)!.map((one) => one.tokens)).toEqual([0, 0, 1_110]);
    // Everything adds up to what the page says was used.
    const month = usageByProject(hours, prices, "month", now, owner);
    const whole = summariseUsage(hours, prices, "month", now).totals;
    expect(month.series.reduce((sum, one) => sum + one.tokens, 0)).toBe(whole.tokens);
    expect(month.bars.flat().reduce((sum, one) => sum + one.micros, 0)).toBeCloseTo(whole.micros);
    const many = usageByProject(Array.from({ length: 12 }, (_, index) => row(at(0, 1), { project: `p${index}`, input: index })), prices, "day", now, owner);
    expect(many.series).toHaveLength(8);
    expect(many.series.at(-1)!.owner).toBeNull();
  });

  it("keeps each project's colour, and never shows one twice beside itself", () => {
    const all = Array.from({ length: 12 }, (_, index) => `p${index}`);
    expect(tonesFor(["p3"], all)).toEqual([3]);
    expect(tonesFor(["p1", "p9", "p2"], all)).toEqual([1, 2, 3]);
    expect(new Set(tonesFor(["p0", "p8", "x", "y", "p1", "p2", "p3", "p4"], all)).size).toBe(8);
  });

  it("names models as people do, and leaves alone what it doesn't know", () => {
    const names = { "claude-haiku-5-5": "Haiku 5.5", "claude-opus-5-6-20261101": "Opus 5.6", haiku: "Haiku", "gpt-6-luna": "GPT-6 Luna", "gpt-6.3-astra": "GPT-6.3 Astra", "gpt-5-5": "GPT-5.5", "glm-5.3": "glm-5.3" };
    for (const [model, name] of Object.entries(names)) expect(modelTitle(model)).toBe(name);
  });

  it("reads what the computer counted", () => {
    expect(computerHours([[10, "codex", "gpt-6.3-astra", 1, 2, 0, 3, 4]])).toEqual([{ hour: 10, provider: "codex", model: "gpt-6.3-astra", input: 1, cachedInput: 2, output: 3, reasoning: 4 }]);
    expect(computerHours([[10, "claude", "claude-haiku-5-5", 1, 2, 0, 3, 4, "Snake game", "p1"]])[0]).toMatchObject({ folder: "Snake game", place: "p1" });
  });
});
