import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { mutation, query } from "./functions";
import { getAuthenticatedAccount } from "./identityShared";
import { priceKey, type ModelPrice, type TokenCount } from "../shared/ai-price";
import { providerOf, SPECTRA_AI_MODEL, type UsageHour, type UsagePart } from "../shared/code-usage";

/*
 * A person's own AI use by hour and model, which the Code page draws
 * (docs/workspace/12-code.md, "Usage"). It is written from the same reports
 * that fill the month (aiCost.ts), so the two never disagree on tokens. What
 * it would cost is worked out when it is read, at the latest prices.
 */

export const USAGE_DAYS_KEPT = 100;
const DAY_MS = 24 * 60 * 60_000;
const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10);

type Source = "spectra" | "own_subscription";
type Entry = TokenCount & { source: Source; model: string; calls: number };
export type CountedModel = TokenCount & { name: string };

const nameOf = (entry: Pick<Entry, "source" | "model">) => `${entry.source} ${entry.model}`.slice(0, 200);

/** Adds what a report grew by, model by model, and returns what is now counted. */
export async function addUsageHours(
  ctx: MutationCtx,
  input: { accountId: Id<"accounts">; entries: readonly Entry[]; before?: readonly CountedModel[]; now: number; /** The code project it was for. */ project?: Id<"spectraArtifacts">; part: UsagePart },
): Promise<CountedModel[]> {
  const counted = new Map((input.before ?? []).map((row) => [row.name, row]));
  const grown: Entry[] = [];
  // A model can have two lines in one report (a search billed apart): they are one model here.
  const whole = new Map<string, Entry>();
  for (const entry of input.entries) {
    const name = nameOf(entry);
    const same = whole.get(name);
    whole.set(name, same ? { ...same, ...sum(same, entry), calls: same.calls + entry.calls } : entry);
  }
  for (const [name, entry] of whole) {
    const before = counted.get(name);
    const growth = less(entry, before);
    if (growth.input || growth.cachedInput || growth.output) grown.push({ source: entry.source, model: entry.model, ...growth, calls: before ? 0 : 1 });
    counted.set(name, { name, ...(before ? sum(before, growth) : kinds(entry)) });
  }
  if (grown.length) {
    const day = dayOf(input.now);
    const hour = new Date(input.now).getUTCHours();
    const row = await ctx.db.query("aiUsageDays").withIndex("by_account_day", (q) => q.eq("accountId", input.accountId).eq("day", day)).unique();
    const hours = [...(row?.hours ?? [])];
    for (const entry of grown) {
      const at = hours.findIndex((one) => one.hour === hour && one.source === entry.source && one.model === entry.model && one.project === input.project && one.part === input.part);
      if (at >= 0) hours[at] = { ...hours[at]!, ...sum(hours[at]!, entry), calls: hours[at]!.calls + entry.calls };
      else if (hours.length < 500) hours.push({ hour, source: entry.source, model: entry.model.slice(0, 160), ...kinds(entry), calls: entry.calls, part: input.part, ...(input.project ? { project: input.project } : {}) });
    }
    if (row) await ctx.db.patch(row._id, { hours });
    else await ctx.db.insert("aiUsageDays", { accountId: input.accountId, day, hours });
  }
  return [...counted.values()];
}

const kinds = (row: TokenCount) => ({
  input: row.input,
  cachedInput: row.cachedInput,
  output: row.output,
  reasoning: row.reasoning,
  ...(row.cacheWrite ? { cacheWrite: row.cacheWrite } : {}),
});
const sum = (a: TokenCount, b: TokenCount) =>
  kinds({
    input: a.input + b.input,
    cachedInput: a.cachedInput + b.cachedInput,
    output: a.output + b.output,
    reasoning: a.reasoning + b.reasoning,
    cacheWrite: (a.cacheWrite ?? 0) + (b.cacheWrite ?? 0),
  });
const less = (now: TokenCount, before: TokenCount | undefined) =>
  kinds({
    input: Math.max(0, now.input - (before?.input ?? 0)),
    cachedInput: Math.max(0, now.cachedInput - (before?.cachedInput ?? 0)),
    output: Math.max(0, now.output - (before?.output ?? 0)),
    reasoning: Math.max(0, now.reasoning - (before?.reasoning ?? 0)),
    cacheWrite: Math.max(0, (now.cacheWrite ?? 0) - (before?.cacheWrite ?? 0)),
  });

/** The person's own use since a day that covers the longest stretch the page shows. */
export const mine = query({
  args: { since: v.number() },
  handler: async (ctx, { since }): Promise<UsageHour[]> => {
    const account = await getAuthenticatedAccount(ctx);
    if (!account) return [];
    const from = Math.max(since, Date.now() - USAGE_DAYS_KEPT * DAY_MS);
    const rows = await ctx.db
      .query("aiUsageDays")
      .withIndex("by_account_day", (q) => q.eq("accountId", account._id).gte("day", dayOf(from)))
      .take(USAGE_DAYS_KEPT + 2);
    return rows.flatMap((row) => {
      const start = Date.parse(`${row.day}T00:00:00Z`) / 3_600_000;
      return row.hours.map(({ hour, source, model, calls: _calls, ...tokens }) => ({
        ...tokens,
        hour: start + hour,
        // Which models are behind Spectra AI isn't theirs to know (docs/ai/HARNESS.md, "Which model answers").
        model: source === "spectra" ? SPECTRA_AI_MODEL : model,
        provider: providerOf(source, model),
      }));
    });
  },
});

const MODELS_ASKED = 60;
const PRICES_ASKED_AGAIN_MS = 10 * 60_000;

/** The latest price of each of these models, by its key. One without a price is left out. */
export const prices = query({
  args: { models: v.array(v.string()) },
  handler: async (ctx, { models }): Promise<Record<string, ModelPrice>> => {
    if (!(await getAuthenticatedAccount(ctx))) return {};
    const found: Record<string, ModelPrice> = {};
    for (const key of [...new Set(models.slice(0, MODELS_ASKED).map(priceKey))]) {
      const row = await ctx.db.query("modelPrices").withIndex("by_key_day", (q) => q.eq("key", key)).order("desc").first();
      if (row) found[key] = { input: row.input, output: row.output, ...(row.cachedInput !== undefined ? { cachedInput: row.cachedInput } : {}), ...(row.reasoning !== undefined ? { reasoning: row.reasoning } : {}) };
    }
    return found;
  },
});

/** Models of the person's own history that no run of Spectra's has used yet: their prices are looked up once. */
export const wantPrices = mutation({
  args: { models: v.array(v.string()) },
  handler: async (ctx, { models }) => {
    const account = await getAuthenticatedAccount(ctx);
    if (!account) return null;
    const keys = [...new Set(models.slice(0, MODELS_ASKED).map(priceKey))].filter((key) => /^(claude|gpt|o\d|codex)[\w-]{0,60}$/.test(key));
    const missing: string[] = [];
    for (const key of keys) if (!(await ctx.db.query("modelPrices").withIndex("by_key_day", (q) => q.eq("key", key)).first())) missing.push(key);
    if (!missing.length) return null;
    // A look-up asks outside. The names come from the page, so a name nobody has a price for could be asked about for ever.
    const last = await ctx.db.query("priceAsks").withIndex("by_account", (q) => q.eq("accountId", account._id)).unique();
    const now = Date.now();
    if (last && now - last.askedAt < PRICES_ASKED_AGAIN_MS) return null;
    if (last) await ctx.db.patch(last._id, { askedAt: now });
    else await ctx.db.insert("priceAsks", { accountId: account._id, askedAt: now });
    await ctx.scheduler.runAfter(0, internal.aiCost.priceModels, { keys: missing });
    return null;
  },
});
