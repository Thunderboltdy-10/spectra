import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { isLongPrompt } from "../../../../shared/ai-price";

/**
 * Token usage for one run execution. Every provider response is recorded here,
 * including failed, repair and fallback passes, parallel creation workers and
 * web research, because the school model-token ceiling must see every call.
 * Only reporting the final pass's usage under-counted exactly the expensive runs.
 */
export type RunUsageTotals = {
  promptTokens: number;
  completionTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  providerCalls: number;
  /** Tokens by kind for each model and who paid (06, "AI"). Keys are `source|model`. */
  byModel: Record<string, ModelTokens>;
};

/** Who pays for a call: Spectra, or the person's own subscription through Spectra for desktop. */
export type UsageSource = "spectra" | "own_subscription";

/** One model's tokens by kind. Input excludes cached input; reasoning is part of output. */
export type ModelTokens = {
  source: UsageSource;
  model: string;
  input: number;
  cachedInput: number;
  output: number;
  reasoning: number;
  calls: number;
  /** Input the provider also kept for later requests, part of `input`: keeping it costs a little more. */
  cacheWrite?: number;
  /** What OpenRouter said the calls cost, in millionths of a dollar: a check, not the price. */
  reportedCostMicros?: number;
  /** These calls also paid for something that isn't tokens (a web search), so the reported cost is the bill. */
  billedAsReported?: boolean;
  /** Requests past the length where this model costs more (shared/ai-price.ts), counted apart. */
  long?: boolean;
};

type Ledger = { kind: "run" | "side"; totals: RunUsageTotals };
const ledger = new AsyncLocalStorage<Ledger>();

const emptyTotals = (): RunUsageTotals => ({
  promptTokens: 0,
  completionTokens: 0,
  reasoningTokens: 0,
  totalTokens: 0,
  providerCalls: 0,
  byModel: {},
});

export function withRunUsageLedger<T>(task: () => Promise<T>) {
  return ledger.run({ kind: "run", totals: emptyTotals() }, task);
}

/** The same count for model work outside a run (side-usage.ts). */
export function withSideUsageLedger<T>(task: () => Promise<T>) {
  return ledger.run({ kind: "side", totals: emptyTotals() }, task);
}

/** True inside a run execution, where every provider response is already counted. */
export function insideRunUsageLedger() {
  return ledger.getStore()?.kind === "run";
}

function count(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}

function record(value: unknown) {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

/** One response's tokens by kind, from OpenRouter, Codex or Claude fields, normalized or raw. */
export function tokenKinds(usage: unknown) {
  const row = record(usage);
  const promptDetails = record(row.prompt_tokens_details);
  const completionDetails = record(row.completion_tokens_details);
  const prompt = count(row.promptTokens ?? row.prompt_tokens);
  const cached = Math.min(
    prompt,
    count(row.cachedTokens ?? row.promptCacheHitTokens ?? row.prompt_cache_hit_tokens ?? promptDetails.cached_tokens),
  );
  const cacheWrite = Math.min(prompt - cached, count(row.promptCacheWriteTokens ?? promptDetails.cache_write_tokens));
  const output = count(row.completionTokens ?? row.completion_tokens);
  const reasoning = Math.min(output, count(row.reasoningTokens ?? completionDetails.reasoning_tokens));
  const cost = typeof row.cost === "number" && Number.isFinite(row.cost) && row.cost >= 0 ? Math.round(row.cost * 1_000_000) : undefined;
  return { prompt, cached, cacheWrite, output, reasoning, cost };
}

/** Records one provider response's usage (normalized or raw OpenAI-style fields). */
export function recordProviderUsage(usage: unknown, call: { model?: string; source?: UsageSource; billedAsReported?: boolean } = {}) {
  const totals = ledger.getStore()?.totals;
  if (!totals || !usage || typeof usage !== "object") return;
  const row = usage as Record<string, unknown>;
  const kinds = tokenKinds(usage);
  totals.promptTokens += kinds.prompt;
  totals.completionTokens += kinds.output;
  totals.reasoningTokens += kinds.reasoning;
  totals.totalTokens += count(row.totalTokens ?? row.total_tokens) || kinds.prompt + kinds.output;
  totals.providerCalls += 1;
  const source = call.source ?? "spectra";
  const model = call.model?.trim() || "unknown";
  // A program on a plan reports many requests as one, so its length says nothing.
  const long = source === "spectra" && isLongPrompt(model, kinds.prompt);
  const key = `${source}|${model}${call.billedAsReported ? "|billed" : ""}${long ? "|long" : ""}`;
  const entry = (totals.byModel[key] ??= { source, model, input: 0, cachedInput: 0, output: 0, reasoning: 0, calls: 0 });
  entry.input += kinds.prompt - kinds.cached;
  entry.cachedInput += kinds.cached;
  entry.output += kinds.output;
  entry.reasoning += kinds.reasoning;
  entry.calls += 1;
  if (kinds.cacheWrite) entry.cacheWrite = (entry.cacheWrite ?? 0) + kinds.cacheWrite;
  if (call.billedAsReported) entry.billedAsReported = true;
  if (long) entry.long = true;
  if (kinds.cost !== undefined) entry.reportedCostMicros = (entry.reportedCostMicros ?? 0) + kinds.cost;
}

/**
 * The execution's usage so far, merged over a pass's own usage record (which
 * keeps timing fields). Undefined outside a run or before any provider call.
 */
export function runUsageSnapshot<T extends object>(passUsage?: T) {
  const totals = ledger.getStore()?.totals;
  if (!totals || totals.providerCalls === 0) return passUsage;
  return { ...(passUsage ?? {}), ...totals };
}

/** The model that did most of this run's work (most calls, then most output), for the run's record. */
export function mainRunModel(): string | undefined {
  const totals = ledger.getStore()?.totals;
  if (!totals) return undefined;
  const ranked = Object.values(totals.byModel).sort(
    (a, b) => b.calls - a.calls || b.output - a.output,
  );
  return ranked[0]?.model;
}
