import { costMicros, priceKey, savedMicros, type ModelPrice, type TokenCount } from "./ai-price";

/*
 * The usage on the Code page (docs/workspace/12-code.md, "Usage"): tokens by
 * hour, model and who made it, from Spectra's own count and, when the person
 * says so, from what Codex and Claude Code kept on their computer. Added up
 * here for the days of the person's own clock.
 */

export type UsageProvider = "codex" | "claude" | "spectra";
export const USAGE_PROVIDERS: readonly UsageProvider[] = ["claude", "codex", "spectra"];

/** What AI was used in: a thread, a work's chat, a code project, a helper, or what Spectra does by itself and beside them. */
export const USAGE_PARTS = ["thread", "work", "code", "helper", "background"] as const;
export type UsagePart = (typeof USAGE_PARTS)[number];

/** Whose chat it was says which part. A helper of a code project is a helper; a passport's reading and a schedule are Spectra's own. */
export function usagePart(thread: { workRole?: string; passport?: unknown; scheduleRunId?: unknown } | null, inCode: boolean): UsagePart {
  if (!thread) return "thread";
  if (thread.passport || thread.scheduleRunId) return "background";
  if (thread.workRole === "helper") return "helper";
  if (inCode) return "code";
  return thread.workRole === "main" ? "work" : "thread";
}

/** One hour of one model. `hour` is in hours since 1970. */
export type UsageHour = TokenCount & {
  hour: number;
  provider: UsageProvider;
  model: string;
  /** Unset for what was used before parts were counted, and for what a computer counted. */
  part?: UsagePart;
  /** The project it was for: its item in the Library. */
  project?: string;
  /** What the computer says of where it was: the name of the folder, and what it calls the project when it is one. */
  folder?: string;
  place?: string;
};

export const USAGE_SPANS = ["day", "week", "month", "quarter"] as const;
export type UsageSpan = (typeof USAGE_SPANS)[number];
export const SPAN_DAYS: Record<UsageSpan, number> = { day: 1, week: 7, month: 30, quarter: 90 };
export const HOUR = 3_600_000;

/** All of Spectra's own AI, whichever model it ran on. */
export const SPECTRA_AI_MODEL = "spectra-ai";

/** Codex and Claude say whose they are; anything else is Spectra's own AI. */
export function providerOf(source: "spectra" | "own_subscription", model: string): UsageProvider {
  if (source === "spectra") return "spectra";
  return model.startsWith("claude") ? "claude" : "codex";
}

/** A model's name without who ran it: "claude/claude-opus-5-6" is "claude-opus-5-6". */
export const modelName = (model: string) => model.replace(/^(codex|claude)\//, "").replace(/^[\w-]+\//, "");

const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
/** As people say it: "claude-haiku-5-5" is "Haiku 5.5", "gpt-6-luna" is "GPT-6 Luna". One that says itself some other way stays as it is. */
export function modelTitle(model: string) {
  if (model === SPECTRA_AI_MODEL) return "Spectra AI";
  const claude = /^claude-([a-z]+)(?:-(\d{1,2})(?:-(\d{1,2}))?)?(?:-\d{8})?$/.exec(/^(fable|opus|sonnet|haiku)(-|$)/.test(model) ? `claude-${model}` : model);
  if (claude) return [capital(claude[1]!), [claude[2], claude[3]].filter(Boolean).join(".")].filter(Boolean).join(" ");
  const gpt = /^gpt-(\d+(?:[.-]\d+)?)((?:-[a-z]+)*)$/.exec(model);
  if (gpt) return [`GPT-${gpt[1]!.replace("-", ".")}`, ...gpt[2]!.split("-").filter(Boolean).map(capital)].join(" ");
  return model;
}

export type UsagePoint = { at: number; by: Record<UsageProvider, { tokens: number; micros: number }> };
export type UsageModel = TokenCount & { key: string; model: string; provider: UsageProvider; tokens: number; micros: number | null };
export type UsageSummary = {
  points: UsagePoint[];
  totals: TokenCount & { tokens: number; micros: number; saved: number };
  providers: Array<{ provider: UsageProvider; tokens: number; micros: number }>;
  models: UsageModel[];
  /** Some of it is by models without a price, so the cost is short of them. */
  unpriced: boolean;
};

export const tokensIn = (count: TokenCount) => count.input + count.cachedInput + count.output;

const nothing = (): TokenCount & { cacheWrite: number } => ({ input: 0, cachedInput: 0, output: 0, reasoning: 0, cacheWrite: 0 });
function add(to: TokenCount, more: TokenCount) {
  to.input += more.input;
  to.cachedInput += more.cachedInput;
  to.output += more.output;
  to.reasoning += more.reasoning;
  to.cacheWrite = (to.cacheWrite ?? 0) + (more.cacheWrite ?? 0);
}

/** Midnight of the day `at` is in, on this clock, moved by whole days: a day is not always 24 hours. */
export function dayStart(at: number, days = 0) {
  const date = new Date(at);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days).getTime();
}

/** Where each point begins: the hours of a day, or the days of a longer stretch, today's last. */
export function pointsOf(span: UsageSpan, now: number): number[] {
  if (span === "day") {
    const last = Math.floor(now / HOUR) * HOUR;
    return Array.from({ length: 24 }, (_, index) => last - (23 - index) * HOUR);
  }
  const days = SPAN_DAYS[span];
  return Array.from({ length: days }, (_, index) => dayStart(now, index - days + 1));
}

export function summariseUsage(hours: readonly UsageHour[], prices: Readonly<Record<string, ModelPrice>>, span: UsageSpan, now: number): UsageSummary {
  const starts = pointsOf(span, now);
  const points: UsagePoint[] = starts.map((at) => ({
    at,
    by: { claude: { tokens: 0, micros: 0 }, codex: { tokens: 0, micros: 0 }, spectra: { tokens: 0, micros: 0 } },
  }));
  const where = new Map(starts.map((at, index) => [at, index]));
  const totals = { ...nothing(), tokens: 0, micros: 0, saved: 0 };
  const models = new Map<string, UsageModel>();
  let unpriced = false;
  for (const row of hours) {
    const at = row.hour * HOUR;
    const point = points[where.get(span === "day" ? at : dayStart(at)) ?? -1];
    if (!point) continue;
    const price = prices[priceKey(row.model)];
    const tokens = tokensIn(row);
    if (!tokens) continue;
    const micros = price ? costMicros(row, price) : 0;
    // Spectra AI costs them nothing, so it has no price to miss.
    if (!price && row.provider !== "spectra") unpriced = true;
    point.by[row.provider].tokens += tokens;
    point.by[row.provider].micros += micros;
    add(totals, row);
    totals.tokens += tokens;
    totals.micros += micros;
    if (price) totals.saved += savedMicros(row, price);
    const model = modelName(row.model);
    const key = `${row.provider}|${priceKey(model)}`;
    const known = models.get(key) ?? { ...nothing(), key, model, provider: row.provider, tokens: 0, micros: price ? 0 : null };
    add(known, row);
    known.tokens += tokens;
    if (known.micros !== null) known.micros += micros;
    models.set(key, known);
  }
  return {
    points,
    totals: { ...totals, saved: Math.max(0, totals.saved) },
    providers: USAGE_PROVIDERS.map((provider) => ({
      provider,
      tokens: points.reduce((sum, point) => sum + point.by[provider].tokens, 0),
      micros: points.reduce((sum, point) => sum + point.by[provider].micros, 0),
    })).filter((row) => row.tokens > 0),
    models: [...models.values()].sort((a, b) => b.tokens - a.tokens),
    unpriced,
  };
}

/* ---------------------------------------------------------- By project, as bars */

const PART_HOURS = 6;
/** Where each bar begins: hours of a day, quarters of the days of a week, days of a longer stretch. */
export function barsOf(span: UsageSpan, now: number): number[] {
  if (span !== "week") return pointsOf(span, now);
  return pointsOf(span, now).flatMap((day) => [0, 6, 12, 18].map((hour) => partStart(day, hour))).filter((at) => at <= now);
}
function partStart(at: number, hour = new Date(at).getHours()) {
  const date = new Date(at);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), Math.floor(hour / PART_HOURS) * PART_HOURS).getTime();
}

export type UsageOwner = { key: string; name: string };
export type UsageOfProjects = {
  starts: number[];
  /** The ones with the most use, the largest first, and all the rest as one without an owner at the end. */
  series: Array<{ owner: UsageOwner | null; tokens: number; micros: number }>;
  /** For each bar, an amount for each of the series. */
  bars: Array<Array<{ tokens: number; micros: number }>>;
};

const NAMED = 7;
/** What each project used, bar by bar. `ownerOf` says whose an hour is, or null for what is no project's. */
export function usageByProject(hours: readonly UsageHour[], prices: Readonly<Record<string, ModelPrice>>, span: UsageSpan, now: number, ownerOf: (hour: UsageHour) => UsageOwner | null): UsageOfProjects {
  const starts = barsOf(span, now);
  const where = new Map(starts.map((at, index) => [at, index]));
  const owners = new Map<string, { owner: UsageOwner | null; tokens: number; micros: number; bars: Map<number, { tokens: number; micros: number }> }>();
  for (const row of hours) {
    const at = row.hour * HOUR;
    const bar = where.get(span === "day" ? at : span === "week" ? partStart(at) : dayStart(at));
    const tokens = tokensIn(row);
    if (bar === undefined || !tokens) continue;
    const price = prices[priceKey(row.model)];
    const micros = price ? costMicros(row, price) : 0;
    const owner = ownerOf(row);
    const known = owners.get(owner?.key ?? "") ?? { owner, tokens: 0, micros: 0, bars: new Map() };
    const there = known.bars.get(bar) ?? { tokens: 0, micros: 0 };
    known.bars.set(bar, { tokens: there.tokens + tokens, micros: there.micros + micros });
    known.tokens += tokens;
    known.micros += micros;
    owners.set(owner?.key ?? "", known);
  }
  const named = [...owners.values()].filter((one) => one.owner).sort((a, b) => b.tokens - a.tokens);
  const rest = [...named.slice(NAMED), ...[...owners.values()].filter((one) => !one.owner)];
  const shown = named.slice(0, NAMED);
  const groups = [...shown.map((one) => [one]), ...(rest.length ? [rest] : [])];
  const total = <Key extends "tokens" | "micros">(group: ReadonlyArray<Record<Key, number> | undefined>, key: Key) => group.reduce((sum, one) => sum + (one?.[key] ?? 0), 0);
  return {
    starts,
    series: groups.map((group, index) => ({ owner: shown[index]?.owner ?? null, tokens: total(group, "tokens"), micros: total(group, "micros") })),
    bars: starts.map((_, bar) => groups.map((group) => { const there = group.map((one) => one.bars.get(bar)); return { tokens: total(there, "tokens"), micros: total(there, "micros") }; })),
  };
}

/**
 * A colour for each of these, by its number among the eight. A project keeps the one
 * its place in the order of all projects gives it; two that would look the same beside
 * each other don't: the later one takes the next that is free.
 */
export function tonesFor(shown: readonly string[], all: readonly string[], tones = 8): number[] {
  const taken = new Set<number>();
  return shown.map((key) => {
    const place = all.indexOf(key);
    let tone = (place < 0 ? all.length : place) % tones;
    for (let tries = 0; taken.has(tone) && tries < tones; tries += 1) tone = (tone + 1) % tones;
    taken.add(tone);
    return tone;
  });
}

/** 7,790,000,000 is "7.79B": three figures, as anyone reads it. */
export function shortCount(count: number) {
  for (const [size, letter] of [[1e12, "T"], [1e9, "B"], [1e6, "M"], [1e3, "K"]] as const) {
    // From where it would round up to a thousand of the smaller one.
    if (count < size * 0.9995) continue;
    const value = count / size;
    return `${Number(value.toPrecision(3))}${letter}`;
  }
  return String(Math.round(count));
}

const DOLLARS = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const ROUND_DOLLARS = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
/** Prices are in dollars everywhere, so the cost is too. Less than a cent is said to be that. */
export function dollars(micros: number, { round = false } = {}) {
  const value = micros / 1e6;
  if (micros > 0 && value < 0.01) return "under $0.01";
  return round && value >= 100 ? ROUND_DOLLARS.format(value) : DOLLARS.format(value);
}

/** What Bridge counted on this computer (bridge-core/src/ai_usage.rs), as the hours Spectra keeps itself. */
export type ComputerRow = readonly [number, string, string, number, number, number, number, number, (string | null)?, (string | null)?];
export function computerHours(rows: readonly ComputerRow[]): UsageHour[] {
  return rows.map(([hour, provider, model, input, cachedInput, cacheWrite, output, reasoning, folder, place]) => ({
    hour, provider: provider === "claude" ? "claude" : "codex", model, input, cachedInput, output, reasoning, ...(cacheWrite ? { cacheWrite } : {}), ...(folder ? { folder } : {}), ...(place ? { place } : {}),
  }));
}
