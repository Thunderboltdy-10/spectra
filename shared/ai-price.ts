/*
 * What tokens cost, and what a stretch of them comes to (docs/workspace/06-data.md,
 * "AI"; docs/workspace/12-code.md, "Usage"). The prices are kept by
 * convex/aiCost.ts; the sums are the same on the server and on the page.
 */

/** Dollars per million tokens of each kind. */
export type ModelPrice = { input: number; cachedInput?: number; output: number; reasoning?: number };

/** Input leaves out what was read from the cache; what was also kept there is part of it. Reasoning is part of output. */
export type TokenCount = { input: number; cachedInput: number; output: number; reasoning: number; cacheWrite?: number };

/**
 * Keeping input for later requests costs a quarter more than reading it, at
 * both makers that charge for it (OpenAI from GPT-5.6, Anthropic).
 * https://openrouter.ai/docs/guides/best-practices/prompt-caching
 */
export const CACHE_WRITE_EXTRA = 0.25;

/**
 * The name a price is found under. OpenRouter says "openai/gpt-5.5",
 * Artificial Analysis "gpt-5-5", a subscription "codex/gpt-5.5": all one model.
 */
export function priceKey(model: string) {
  const last = model.trim().toLowerCase().split("/").pop() ?? "";
  return last
    .replace(/:.*$/, "")
    .replace(/\[.*\]$/, "")
    .replace(/-\d{4}-?\d{2}-?\d{2}$/, "")
    .replace(/[._\s]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

/** Models that cost more for a request whose prompt is longer than this: every token of that request, by the same factor. */
const LONG_PROMPTS: Record<string, { over: number; times: number }> = { "claude-haiku-5-5": { over: 100_000, times: 5 } };

/** Whether a request with a prompt of this many tokens (read from the cache or not) costs the higher price. */
export const isLongPrompt = (model: string, promptTokens: number) => promptTokens > (LONG_PROMPTS[priceKey(model)]?.over ?? Infinity);

/** The price of a model's long requests. */
export function longPromptPrice(model: string, price: ModelPrice): ModelPrice {
  const times = LONG_PROMPTS[priceKey(model)]?.times ?? 1;
  return {
    input: price.input * times,
    output: price.output * times,
    ...(price.cachedInput !== undefined ? { cachedInput: price.cachedInput * times } : {}),
    ...(price.reasoning !== undefined ? { reasoning: price.reasoning * times } : {}),
  };
}

/** Millionths of a dollar for each kind of token. Cached input without its own price is billed as input: never cheaper than the bill. */
export function costParts(tokens: TokenCount, price: ModelPrice) {
  const reasoningApart = price.reasoning !== undefined && price.reasoning !== price.output;
  return {
    input: tokens.input * price.input + (tokens.cacheWrite ?? 0) * price.input * CACHE_WRITE_EXTRA,
    cachedInput: tokens.cachedInput * (price.cachedInput ?? price.input),
    output: reasoningApart ? (tokens.output - tokens.reasoning) * price.output + tokens.reasoning * price.reasoning! : tokens.output * price.output,
  };
}

/** Tokens times price, in millionths of a dollar. */
export function costMicros(tokens: TokenCount, price: ModelPrice) {
  const parts = costParts(tokens, price);
  return Math.round(parts.input + parts.cachedInput + parts.output);
}

/** What reading from the cache saved, against reading the same words as new. */
export const savedMicros = (tokens: TokenCount, price: ModelPrice) =>
  Math.round(tokens.cachedInput * (price.input - (price.cachedInput ?? price.input)) - (tokens.cacheWrite ?? 0) * price.input * CACHE_WRITE_EXTRA);
