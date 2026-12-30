import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, mutation, query } from "./functions";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { getAuthenticatedAccount, getAuthenticatedActor } from "./identityShared";
import { vTokenKinds } from "./aiCostSchema";
import { logAiUsage } from "./usageLog";
import { effectiveLimit } from "./limitsShared";
import { LIMITS } from "../shared/limits";
import { costMicros, longPromptPrice, priceKey, type ModelPrice } from "../shared/ai-price";
import { addUsageHours, type CountedModel } from "./aiUsage";
import type { UsagePart } from "../shared/code-usage";
import { onPlan, readModelSettings } from "../shared/models";

export { costMicros, priceKey, type ModelPrice };

/*
 * What AI costs (docs/workspace/06-data.md, "AI"). Every model call is kept as
 * its raw tokens by kind and priced from that day's cached prices. Prices come
 * from Artificial Analysis once a day, with OpenRouter's models list for a
 * model or token kind it doesn't list. OpenRouter's own reported cost is kept
 * beside Spectra's price as a check. The person's own subscriptions are a
 * separate series and never count toward Spectra's costs or the allowance.
 */

/** Millionths of a dollar: integers, so sums never drift. */
export const MICROS_PER_DOLLAR = 1_000_000;
/** The default monthly AI allowance per person (06, "Limits"). */
export const DEFAULT_AI_ALLOWANCE_MICROS = LIMITS.ai_month.defaultValue;
/** The allowance warns once, here. */
export const AI_ALLOWANCE_WARN_SHARE = 0.8;

const ARTIFICIAL_ANALYSIS_URL = "https://artificialanalysis.ai/api/v2/language/models/free";
const OPENROUTER_MODELS_URL = "https://openrouter.ai/api/v1/models";
/** The model of Spectra AI's own answers (harness/anthropic.ts), so its price is there before its first one. */
const ANSWERS_MODEL = "anthropic/claude-haiku-5.5";
/** Models priced in the last month keep being priced each day. */
const TRACK_DAYS = 30;

export type TokenKinds = { input: number; cachedInput: number; output: number; reasoning: number };
export type UsageSource = "spectra" | "own_subscription";
export type ModelUsageEntry = TokenKinds & {
  source: UsageSource;
  model: string;
  calls: number;
  /** Part of `input` that the provider also kept for later requests. */
  cacheWrite?: number;
  reportedCostMicros?: number;
  /** The calls also paid for a web search, which has no tokens: the reported cost is the bill. */
  billedAsReported?: boolean;
  /** Requests past the length where this model costs more. */
  long?: boolean;
};

const ZERO: TokenKinds = { input: 0, cachedInput: 0, output: 0, reasoning: 0 };

export const day = (at: number) => new Date(at).toISOString().slice(0, 10);
export const month = (at: number) => new Date(at).toISOString().slice(0, 7);

function count(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}

/** The ledger's per-model entries out of a run's usage report, whatever else it carries. */
export function usageEntries(usage: unknown): ModelUsageEntry[] {
  const byModel = usage && typeof usage === "object" ? (usage as { byModel?: unknown }).byModel : undefined;
  if (!byModel || typeof byModel !== "object") return [];
  return Object.values(byModel as Record<string, unknown>).flatMap((raw) => {
    if (!raw || typeof raw !== "object") return [];
    const row = raw as Record<string, unknown>;
    const model = typeof row.model === "string" && row.model ? row.model : "unknown";
    return [{
      source: row.source === "own_subscription" ? "own_subscription" as const : "spectra" as const,
      model,
      input: count(row.input),
      cachedInput: count(row.cachedInput),
      output: count(row.output),
      reasoning: count(row.reasoning),
      calls: count(row.calls),
      ...(count(row.cacheWrite) ? { cacheWrite: Math.min(count(row.cacheWrite), count(row.input)) } : {}),
      ...(row.billedAsReported === true ? { billedAsReported: true } : {}),
      ...(row.long === true ? { long: true } : {}),
      ...(typeof row.reportedCostMicros === "number" ? { reportedCostMicros: count(row.reportedCostMicros) } : {}),
    }];
  });
}

const addKinds = (a: TokenKinds, b: TokenKinds): TokenKinds => ({
  input: a.input + b.input,
  cachedInput: a.cachedInput + b.cachedInput,
  output: a.output + b.output,
  reasoning: a.reasoning + b.reasoning,
});

const growthOf = (now: TokenKinds, before: TokenKinds | undefined): TokenKinds => ({
  input: Math.max(0, now.input - (before?.input ?? 0)),
  cachedInput: Math.max(0, now.cachedInput - (before?.cachedInput ?? 0)),
  output: Math.max(0, now.output - (before?.output ?? 0)),
  reasoning: Math.max(0, now.reasoning - (before?.reasoning ?? 0)),
});

const anyTokens = (tokens: TokenKinds) => tokens.input + tokens.cachedInput + tokens.output + tokens.reasoning > 0;

/** The latest price on or before `at` for each key. */
async function latestPrices(ctx: QueryCtx, keys: string[], at: number) {
  const prices = new Map<string, Doc<"modelPrices">>();
  for (const key of [...new Set(keys)]) {
    const row = await ctx.db
      .query("modelPrices")
      .withIndex("by_key_day", (q) => q.eq("key", key).lte("day", day(at)))
      .order("desc")
      .first();
    if (row) prices.set(key, row);
  }
  return prices;
}

/** Per worker, what a run's usage already counted, so each report adds only its growth. */
export type MeteredCost = {
  tokens: TokenKinds;
  ownTokens: TokenKinds;
  costMicros: number;
  ownCostMicros: number;
  reportedCostMicros: number;
  /** Models sent to be priced late: their cost so far arrives with the price. */
  lateKeys?: string[];
  /** Tokens of each model counted so far, for the use by hour and model (aiUsage.ts). */
  models?: CountedModel[];
};

/** A cumulative usage report, priced and summed by who paid. */
async function pricedTotals(ctx: QueryCtx, entries: ModelUsageEntry[], at: number) {
  const prices = await latestPrices(ctx, entries.map((entry) => priceKey(entry.model)), at);
  const totals: MeteredCost = { tokens: ZERO, ownTokens: ZERO, costMicros: 0, ownCostMicros: 0, reportedCostMicros: 0 };
  const unpriced: ModelUsageEntry[] = [];
  for (const entry of entries) {
    const price = prices.get(priceKey(entry.model));
    const priced = price ? costMicros(entry, entry.long ? longPromptPrice(entry.model, price) : price) : 0;
    const cost = entry.billedAsReported ? Math.max(priced, entry.reportedCostMicros ?? 0) : priced;
    if (!price && anyTokens(entry) && entry.model !== "unknown") unpriced.push(entry);
    if (entry.source === "own_subscription") {
      totals.ownTokens = addKinds(totals.ownTokens, entry);
      totals.ownCostMicros += cost;
    } else {
      totals.tokens = addKinds(totals.tokens, entry);
      totals.costMicros += cost;
      totals.reportedCostMicros += entry.reportedCostMicros ?? 0;
    }
  }
  return { totals, unpriced };
}

/** The person's row for a month, made on first use. */
async function monthRow(ctx: MutationCtx, accountId: Id<"accounts">, schoolId: Id<"schools"> | undefined, key: string, now: number) {
  const row = await ctx.db
    .query("aiUsageMonth")
    .withIndex("by_account_month", (q) => q.eq("accountId", accountId).eq("month", key))
    .unique();
  if (row) return row;
  const id = await ctx.db.insert("aiUsageMonth", {
    accountId,
    ...(schoolId ? { schoolId } : {}),
    month: key,
    costMicros: 0,
    reportedCostMicros: 0,
    tokens: ZERO,
    ownCostMicros: 0,
    ownTokens: ZERO,
    runs: 0,
    updatedAt: now,
  });
  return (await ctx.db.get(id))!;
}

async function addToMonth(
  ctx: MutationCtx,
  input: {
    accountId: Id<"accounts">;
    schoolId?: Id<"schools">;
    growth: MeteredCost;
    newRun: boolean;
    now: number;
  },
) {
  const { growth } = input;
  if (!anyTokens(growth.tokens) && !anyTokens(growth.ownTokens) && !growth.costMicros && !input.newRun) return;
  const row = await monthRow(ctx, input.accountId, input.schoolId, month(input.now), input.now);
  const costMicros = row.costMicros + growth.costMicros;
  const allowance = await allowanceMicros(ctx, input.accountId);
  const crossedWarning = !row.warnedAt && costMicros >= allowance * AI_ALLOWANCE_WARN_SHARE;
  await ctx.db.patch(row._id, {
    costMicros,
    reportedCostMicros: row.reportedCostMicros + growth.reportedCostMicros,
    tokens: addKinds(row.tokens, growth.tokens),
    ownCostMicros: row.ownCostMicros + growth.ownCostMicros,
    ownTokens: addKinds(row.ownTokens, growth.ownTokens),
    runs: row.runs + (input.newRun ? 1 : 0),
    ...(crossedWarning ? { warnedAt: input.now } : {}),
    updatedAt: input.now,
  });
}

/**
 * Adds a run report's growth to the person's month, and returns what is now
 * counted for this worker. Models without a price yet are priced by a
 * scheduled action that fetches it and adds their cost then.
 */
export async function recordRunCost(
  ctx: MutationCtx,
  input: {
    accountId: Id<"accounts">;
    schoolId?: Id<"schools">;
    usage: unknown;
    before?: MeteredCost;
    newRun: boolean;
    now: number;
    /** The worker whose report this is, so a late price lands on its count. None for work outside a run. */
    run?: { runId: Id<"spectraAiRuns">; executionId: string; workerId: string };
    /** What it was used in; what isn't a run is Spectra's own work beside them. */
    part?: UsagePart;
    /** The code project the run was for. */
    project?: Id<"spectraArtifacts">;
  },
): Promise<MeteredCost | undefined> {
  const entries = usageEntries(input.usage);
  if (!entries.length) return input.before;
  const { totals, unpriced } = await pricedTotals(ctx, entries, input.now);
  const before = input.before;
  const growth: MeteredCost = {
    tokens: growthOf(totals.tokens, before?.tokens),
    ownTokens: growthOf(totals.ownTokens, before?.ownTokens),
    costMicros: Math.max(0, totals.costMicros - (before?.costMicros ?? 0)),
    ownCostMicros: Math.max(0, totals.ownCostMicros - (before?.ownCostMicros ?? 0)),
    reportedCostMicros: Math.max(0, totals.reportedCostMicros - (before?.reportedCostMicros ?? 0)),
  };
  await addToMonth(ctx, { accountId: input.accountId, schoolId: input.schoolId, growth, newRun: input.newRun, now: input.now });
  logRunGrowth(input.accountId, input.schoolId, entries, growth);
  const models = await addUsageHours(ctx, { accountId: input.accountId, entries, before: before?.models, now: input.now, project: input.project, part: input.part ?? "background" });
  const sent = new Set(before?.lateKeys ?? []);
  const late = unpriced.filter((entry) => !sent.has(priceKey(entry.model)));
  if (late.length)
    await ctx.scheduler.runAfter(0, internal.aiCost.priceLate, {
      accountId: input.accountId,
      month: month(input.now),
      ...input.run,
      entries: late.map(({ source, model, input: tokensIn, cachedInput, output, reasoning, cacheWrite, long }) => ({
        source,
        model,
        tokens: { input: tokensIn, cachedInput, output, reasoning },
        ...(cacheWrite ? { cacheWrite } : {}),
        ...(long ? { long } : {}),
      })),
    });
  const lateKeys = [...sent, ...late.map((entry) => priceKey(entry.model))];
  return {
    ...(lateKeys.length ? { lateKeys: [...new Set(lateKeys)] } : {}),
    models,
    tokens: before ? addKinds(before.tokens, growth.tokens) : totals.tokens,
    ownTokens: before ? addKinds(before.ownTokens, growth.ownTokens) : totals.ownTokens,
    costMicros: Math.max(totals.costMicros, before?.costMicros ?? 0),
    ownCostMicros: Math.max(totals.ownCostMicros, before?.ownCostMicros ?? 0),
    reportedCostMicros: Math.max(totals.reportedCostMicros, before?.reportedCostMicros ?? 0),
  };
}

/**
 * Model work outside a run (the brief, sorting mail, marking a quiz, building
 * and testing an agent, a note told to Memory): one report per job, added to
 * the same month as the person's runs.
 */
export const recordSideWork = mutation({
  args: { usage: v.any() },
  handler: async (ctx, args): Promise<null> => {
    const actor = await getAuthenticatedActor(ctx);
    const accountId = actor?.accountId ?? (await getAuthenticatedAccount(ctx))?._id;
    if (!accountId) return null;
    await recordRunCost(ctx, {
      accountId,
      ...(actor ? { schoolId: actor.schoolId } : {}),
      usage: args.usage,
      newRun: false,
      now: Date.now(),
    });
    return null;
  },
});

/** Side work one account may begin in an hour: one every six seconds all hour long, so only a script gets there. */
export const SIDE_WORK_PER_HOUR = 600;
const HOUR_MS = 60 * 60_000;

/**
 * Lets model work outside a run begin. Its cost is known only when it ends, so
 * what begins is counted too: a script sending hundreds of requests at once
 * would otherwise all pass before the first one is paid for.
 */
export async function admitSideWork(ctx: MutationCtx, accountId: Id<"accounts">, now: number) {
  await assertAiAllowance(ctx, accountId, now);
  const row = await ctx.db.query("spectraRunAdmissions").withIndex("by_account", (q) => q.eq("accountId", accountId)).unique();
  const hourStart = Math.floor(now / HOUR_MS) * HOUR_MS;
  const count = row?.side?.hourStart === hourStart ? row.side.count : 0;
  if (count >= SIDE_WORK_PER_HOUR) throw new Error("AI_SIDE_WORK_BUSY: That was a lot of AI requests in one hour. Wait a little, then try again.");
  const side = { hourStart, count: count + 1 };
  if (row) await ctx.db.patch(row._id, { side });
  else await ctx.db.insert("spectraRunAdmissions", { accountId, hourStart, count: 0, previous: 0, side });
}

/** The same for work that has a plain way to go on without AI: whether it may use it. */
export const beginSideWork = mutation({
  args: {},
  handler: async (ctx): Promise<boolean> => {
    const account = await getAuthenticatedAccount(ctx);
    if (!account) return false;
    return admitSideWork(ctx, account._id, Date.now()).then(() => true, () => false);
  },
});

/** The model that used the most tokens of a source: the line's model. */
function leadingModel(entries: ModelUsageEntry[], source: UsageSource) {
  let best: ModelUsageEntry | undefined;
  for (const entry of entries)
    if (entry.source === source && (!best || entry.input + entry.output > best.input + best.output)) best = entry;
  return best?.model ?? "unknown";
}

/** The telemetry line for a report's growth (06): one per source that grew. */
function logRunGrowth(accountId: Id<"accounts">, schoolId: Id<"schools"> | undefined, entries: ModelUsageEntry[], growth: MeteredCost) {
  const base = { person: accountId, ...(schoolId ? { school: schoolId } : {}) };
  if (anyTokens(growth.tokens) || growth.costMicros)
    logAiUsage({ ...base, source: "spectra", model: leadingModel(entries, "spectra"), tokens: growth.tokens, micros: growth.costMicros, reportedMicros: growth.reportedCostMicros });
  if (anyTokens(growth.ownTokens) || growth.ownCostMicros)
    logAiUsage({ ...base, source: "own_subscription", model: leadingModel(entries, "own_subscription"), tokens: growth.ownTokens, micros: growth.ownCostMicros, reportedMicros: 0 });
}

/** The person's monthly allowance: the default, or the most specific override still running (09, "Limits"). */
export async function allowanceMicros(ctx: QueryCtx, accountId: Id<"accounts">, schoolId?: Id<"schools">) {
  return (await effectiveLimit(ctx, { accountId, ...(schoolId ? { schoolId } : {}) }, "ai_month", Date.now())).value;
}

export const ALLOWANCE_SPENT_MESSAGE = "You've used this month's AI. It resets on the 1st.";

/** Whether a plan of their own answers, or goes on where Spectra AI is used up: the allowance never limits those. */
async function hasOwnSubscription(ctx: QueryCtx, accountId: Id<"accounts">) {
  const layers = await ctx.db
    .query("accountPreferences")
    .withIndex("by_account", (q) => q.eq("accountId", accountId))
    .take(50);
  const layer = layers.find((row) => row.scope === "account");
  const { main, atLimit } = readModelSettings((layer?.values as { ai?: unknown } | undefined)?.ai);
  return [main, ...atLimit].some((choice) => onPlan(choice.maker));
}

/** Until when the month's Spectra AI is used up. Null while there is some left. */
export async function allowanceSpentUntil(ctx: QueryCtx, accountId: Id<"accounts">, now: number): Promise<number | null> {
  const row = await ctx.db
    .query("aiUsageMonth")
    .withIndex("by_account_month", (q) => q.eq("accountId", accountId).eq("month", month(now)))
    .unique();
  if (!row || row.costMicros < (await allowanceMicros(ctx, accountId))) return null;
  const today = new Date(now);
  return Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 1);
}

/** New runs wait once the month's allowance is used; a run in progress finishes its answer. */
export async function assertAiAllowance(ctx: QueryCtx, accountId: Id<"accounts">, now: number) {
  if ((await allowanceSpentUntil(ctx, accountId, now)) === null) return;
  if (await hasOwnSubscription(ctx, accountId)) return;
  throw new Error(ALLOWANCE_SPENT_MESSAGE);
}

/** Most people a month's rows are read for in one overview; past it the total is marked partial. */
const MONTH_ROWS_READ = 5_000;

/** A school's AI this month as a share of its people's allowances: what the school admin sees. */
export async function schoolAiMonth(ctx: QueryCtx, schoolId: Id<"schools">, people: number, now: number) {
  const rows = await ctx.db
    .query("aiUsageMonth")
    .withIndex("by_school_month", (q) => q.eq("schoolId", schoolId).eq("month", month(now)))
    .take(MONTH_ROWS_READ);
  const spent = rows.reduce((sum, row) => sum + row.costMicros, 0);
  const each = (await effectiveLimit(ctx, { schoolId }, "ai_month", now)).value;
  const allowance = Math.max(1, people) * each;
  return { share: Math.min(1, spent / allowance), people: rows.length, partial: rows.length === MONTH_ROWS_READ };
}

/**
 * Each person's AI this month as a share of their own allowance, for School
 * admin › People. Only people who used AI are read; the rest are at 0.
 */
export async function schoolAiShares(ctx: QueryCtx, schoolId: Id<"schools">, now: number) {
  const rows = await ctx.db
    .query("aiUsageMonth")
    .withIndex("by_school_month", (q) => q.eq("schoolId", schoolId).eq("month", month(now)))
    .take(MONTH_ROWS_READ);
  const shares = new Map<string, number>();
  for (const row of rows) {
    if (row.costMicros <= 0) continue;
    const each = (await effectiveLimit(ctx, { accountId: row.accountId, schoolId }, "ai_month", now)).value;
    shares.set(row.accountId, Math.min(1, row.costMicros / Math.max(1, each)));
  }
  return shares;
}

/** Everyone's AI this month in dollars, with OpenRouter's reported cost beside it: what the superadmin sees. */
export async function platformAiMonth(ctx: QueryCtx, now: number) {
  const rows = await ctx.db
    .query("aiUsageMonth")
    .withIndex("by_month", (q) => q.eq("month", month(now)))
    .take(MONTH_ROWS_READ);
  const bySchool = new Map<string, number>();
  for (const row of rows) if (row.schoolId) bySchool.set(row.schoolId, (bySchool.get(row.schoolId) ?? 0) + row.costMicros);
  return {
    costMicros: rows.reduce((sum, row) => sum + row.costMicros, 0),
    reportedCostMicros: rows.reduce((sum, row) => sum + row.reportedCostMicros, 0),
    ownCostMicros: rows.reduce((sum, row) => sum + row.ownCostMicros, 0),
    people: rows.length,
    partial: rows.length === MONTH_ROWS_READ,
    /** Schools by this month's AI cost, most first. */
    bySchool: [...bySchool].sort((a, b) => b[1] - a[1]).slice(0, 10),
  };
}

function firstOfNextMonth(now: number) {
  const date = new Date(now);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
}

/** This month's AI as a share of the allowance: what Settings › Spectra AI shows. Never dollars. */
export const mine = query({
  args: {},
  handler: async (ctx) => {
    const actor = await getAuthenticatedAccount(ctx);
    if (!actor) return null;
    const now = Date.now();
    const row = await ctx.db
      .query("aiUsageMonth")
      .withIndex("by_account_month", (q) => q.eq("accountId", actor._id).eq("month", month(now)))
      .unique();
    const allowance = await allowanceMicros(ctx, actor._id);
    return {
      share: row ? Math.min(1, row.costMicros / allowance) : 0,
      warned: Boolean(row?.warnedAt),
      resetsAt: firstOfNextMonth(now),
      ownSubscriptionRuns: Boolean(row && anyTokens(row.ownTokens)),
    };
  },
});

// ------------------------------------------------------------------- prices

type FetchedPrice = ModelPrice & { key: string; model: string; source: "artificial_analysis" | "openrouter" };

const perMillion = (value: unknown) => {
  const number = typeof value === "string" ? Number(value) : value;
  return typeof number === "number" && Number.isFinite(number) && number >= 0 ? number : undefined;
};

/** OpenRouter prices per token, as strings. */
export function openRouterPrices(payload: unknown): Map<string, FetchedPrice> {
  const rows = payload && typeof payload === "object" ? (payload as { data?: unknown }).data : undefined;
  const prices = new Map<string, FetchedPrice>();
  for (const raw of Array.isArray(rows) ? rows : []) {
    const row = raw as { id?: unknown; pricing?: Record<string, unknown> };
    if (typeof row.id !== "string" || !row.pricing) continue;
    const scale = (value: unknown) => {
      const price = perMillion(value);
      return price === undefined ? undefined : price * 1_000_000;
    };
    const input = scale(row.pricing.prompt);
    const output = scale(row.pricing.completion);
    if (input === undefined || output === undefined) continue;
    const key = priceKey(row.id);
    if (prices.has(key)) continue;
    const cachedInput = scale(row.pricing.input_cache_read);
    const reasoning = scale(row.pricing.internal_reasoning);
    prices.set(key, {
      key,
      model: row.id,
      source: "openrouter",
      input,
      output,
      ...(cachedInput !== undefined ? { cachedInput } : {}),
      ...(reasoning ? { reasoning } : {}),
    });
  }
  return prices;
}

/** Artificial Analysis prices, per million tokens already. */
export function artificialAnalysisPrices(rows: unknown[]): Map<string, FetchedPrice> {
  const prices = new Map<string, FetchedPrice>();
  for (const raw of rows) {
    const row = raw as { slug?: unknown; name?: unknown; pricing?: Record<string, unknown> };
    const name = typeof row.slug === "string" ? row.slug : typeof row.name === "string" ? row.name : "";
    if (!name || !row.pricing) continue;
    const input = perMillion(row.pricing.price_1m_input_tokens);
    const output = perMillion(row.pricing.price_1m_output_tokens);
    if (input === undefined || output === undefined || (input === 0 && output === 0)) continue;
    const cachedInput = perMillion(row.pricing.price_1m_cache_hit_tokens);
    const key = priceKey(name);
    prices.set(key, { key, model: name, source: "artificial_analysis", input, output, ...(cachedInput ? { cachedInput } : {}) });
  }
  return prices;
}

/** Artificial Analysis first; OpenRouter for what it doesn't list, a missing token kind included. */
export function mergePrices(primary: Map<string, FetchedPrice>, fallback: Map<string, FetchedPrice>, keys: string[]) {
  return keys.flatMap((key) => {
    const main = primary.get(key);
    const spare = fallback.get(key);
    if (!main) return spare ? [spare] : [];
    return [{
      ...main,
      ...(main.cachedInput === undefined && spare?.cachedInput !== undefined ? { cachedInput: spare.cachedInput } : {}),
      ...(main.reasoning === undefined && spare?.reasoning !== undefined ? { reasoning: spare.reasoning } : {}),
    }];
  });
}

async function fetchJson(url: string, headers: Record<string, string> = {}) {
  const response = await fetch(url, { headers: { accept: "application/json", ...headers } });
  if (!response.ok) throw new Error(`${new URL(url).host} answered ${response.status}`);
  return response.json() as Promise<unknown>;
}

async function fetchPrices(keys: string[]) {
  const fallback = await fetchJson(OPENROUTER_MODELS_URL).then(openRouterPrices).catch(() => new Map<string, FetchedPrice>());
  const key = process.env.ARTIFICIAL_ANALYSIS_API_KEY?.trim();
  const rows: unknown[] = [];
  if (key) {
    // The free tier allows 100 requests a day; a handful of pages covers every model.
    for (let page = 1; page <= 5; page += 1) {
      const payload = (await fetchJson(`${ARTIFICIAL_ANALYSIS_URL}?page=${page}`, { "x-api-key": key }).catch(() => null)) as
        | { data?: unknown[]; pagination?: { has_more?: boolean } }
        | null;
      if (!payload) break;
      rows.push(...(payload.data ?? []));
      if (!payload.pagination?.has_more) break;
    }
  }
  return mergePrices(artificialAnalysisPrices(rows), fallback, keys);
}

const vFetchedPrice = v.object({
  key: v.string(),
  model: v.string(),
  source: v.union(v.literal("artificial_analysis"), v.literal("openrouter")),
  input: v.number(),
  cachedInput: v.optional(v.number()),
  output: v.number(),
  reasoning: v.optional(v.number()),
});

/** Today's price for each model, one row per model and day. */
export const savePrices = internalMutation({
  args: { prices: v.array(vFetchedPrice), at: v.number() },
  handler: async (ctx, args) => {
    const today = day(args.at);
    for (const price of args.prices) {
      const existing = await ctx.db
        .query("modelPrices")
        .withIndex("by_key_day", (q) => q.eq("key", price.key).eq("day", today))
        .unique();
      const row = { ...price, day: today, fetchedAt: args.at, expiresAt: args.at + 400 * 24 * 60 * 60_000 };
      if (existing) await ctx.db.replace(existing._id, row);
      else await ctx.db.insert("modelPrices", row);
    }
    return { saved: args.prices.length };
  },
});

/** The models worth pricing today: those configured, and those priced in the last month. */
export const trackedKeys = internalQuery({
  args: { at: v.number() },
  handler: async (ctx, args) => {
    const since = day(args.at - TRACK_DAYS * 24 * 60 * 60_000);
    const rows = await ctx.db
      .query("modelPrices")
      .withIndex("by_day", (q) => q.gte("day", since))
      .take(2_000);
    return [...new Set(rows.map((row) => row.key))];
  },
});

function configuredModels() {
  return [
    "SPECTRA_MODEL_ID",
    "SPECTRA_FALLBACK_MODEL_ID",
    "SPECTRA_DAILY_MODEL_ID",
    "SPECTRA_JUDGE_MODEL_ID",
    "SPECTRA_SEARCH_MODEL_ID",
  ].flatMap((name) => (process.env[name]?.trim() ? [process.env[name]!.trim()] : [])).concat(ANSWERS_MODEL);
}

/** The daily price job. */
export const refreshPrices = internalAction({
  args: {},
  handler: async (ctx): Promise<{ saved: number }> => {
    const at = Date.now();
    const tracked: string[] = await ctx.runQuery(internal.aiCost.trackedKeys, { at });
    const keys = [...new Set([...tracked, ...configuredModels().map(priceKey)])].filter(Boolean);
    if (!keys.length) return { saved: 0 };
    const prices = await fetchPrices(keys);
    return await ctx.runMutation(internal.aiCost.savePrices, { prices, at });
  },
});

/** Models asked about for the first time, outside a run (aiUsage.ts). */
export const priceModels = internalAction({
  args: { keys: v.array(v.string()) },
  handler: async (ctx, { keys }): Promise<null> => {
    const prices = await fetchPrices(keys);
    if (prices.length) await ctx.runMutation(internal.aiCost.savePrices, { prices, at: Date.now() });
    return null;
  },
});

const vLateEntry = v.object({
  source: v.union(v.literal("spectra"), v.literal("own_subscription")),
  model: v.string(),
  tokens: vTokenKinds,
  cacheWrite: v.optional(v.number()),
  long: v.optional(v.boolean()),
});

/** A run used a model with no price yet: price it now and add its cost to the month it was used in. */
const vLateRun = {
  runId: v.optional(v.id("spectraAiRuns")),
  executionId: v.optional(v.string()),
  workerId: v.optional(v.string()),
};

export const priceLate = internalAction({
  args: { accountId: v.id("accounts"), month: v.string(), entries: v.array(vLateEntry), ...vLateRun },
  handler: async (ctx, args): Promise<{ priced: number }> => {
    const at = Date.now();
    const prices = await fetchPrices([...new Set(args.entries.map((entry) => priceKey(entry.model)))]);
    if (!prices.length) return { priced: 0 };
    await ctx.runMutation(internal.aiCost.savePrices, { prices, at });
    await ctx.runMutation(internal.aiCost.addLateCost, {
      accountId: args.accountId,
      month: args.month,
      entries: args.entries,
      prices,
      ...(args.runId ? { runId: args.runId, executionId: args.executionId, workerId: args.workerId } : {}),
    });
    return { priced: prices.length };
  },
});

/**
 * The late cost joins the month and the worker's count. The worker's next
 * report prices the model itself and adds only what came after.
 */
export const addLateCost = internalMutation({
  args: { accountId: v.id("accounts"), month: v.string(), entries: v.array(vLateEntry), prices: v.array(vFetchedPrice), ...vLateRun },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("aiUsageMonth")
      .withIndex("by_account_month", (q) => q.eq("accountId", args.accountId).eq("month", args.month))
      .unique();
    if (!row) return;
    const byKey = new Map(args.prices.map((price) => [price.key, price]));
    let cost = 0;
    let own = 0;
    for (const entry of args.entries) {
      const price = byKey.get(priceKey(entry.model));
      if (!price) continue;
      const priced = costMicros({ ...entry.tokens, cacheWrite: entry.cacheWrite }, entry.long ? longPromptPrice(entry.model, price) : price);
      if (entry.source === "own_subscription") own += priced;
      else cost += priced;
    }
    if (!cost && !own) return;
    await ctx.db.patch(row._id, { costMicros: row.costMicros + cost, ownCostMicros: row.ownCostMicros + own, updatedAt: Date.now() });
    // The tokens were logged with their report; only the price arrives now.
    const base = { person: args.accountId, ...(row.schoolId ? { school: row.schoolId } : {}), tokens: ZERO, reportedMicros: 0 };
    const model = args.entries[0]?.model ?? "unknown";
    if (cost) logAiUsage({ ...base, source: "spectra", model, micros: cost });
    if (own) logAiUsage({ ...base, source: "own_subscription", model, micros: own });
    const run = args.runId ? await ctx.db.get(args.runId) : null;
    const metered = run?.meteredUsage;
    if (!run || !metered || metered.executionId !== args.executionId) return;
    await ctx.db.patch(run._id, {
      meteredUsage: {
        ...metered,
        workers: (metered.workers ?? []).map((worker) =>
          worker.workerId === args.workerId && worker.cost
            ? { ...worker, cost: { ...worker.cost, costMicros: worker.cost.costMicros + cost, ownCostMicros: worker.cost.ownCostMicros + own } }
            : worker,
        ),
      },
    });
  },
});
