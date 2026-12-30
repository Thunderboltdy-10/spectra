import { v } from "convex/values";

/** Tokens by kind (06, "AI"): input excludes cached input; reasoning is part of output. */
export const vTokenKinds = v.object({
  input: v.number(),
  cachedInput: v.number(),
  output: v.number(),
  reasoning: v.number(),
});

/** What one worker's usage reports have already counted (aiCost.ts). */
export const vMeteredCost = v.object({
  tokens: vTokenKinds,
  ownTokens: vTokenKinds,
  costMicros: v.number(),
  ownCostMicros: v.number(),
  reportedCostMicros: v.number(),
  /** Models sent to be priced late: their cost so far arrives with the price. */
  lateKeys: v.optional(v.array(v.string())),
  /** Tokens of each model counted so far, by "source model", for the use by hour and model (aiUsage.ts). */
  models: v.optional(v.array(v.object({ name: v.string(), ...vTokenKinds.fields, cacheWrite: v.optional(v.number()) }))),
});
