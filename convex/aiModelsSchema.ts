import { defineTable } from "convex/server";
import { v } from "convex/values";
import { readChatModels, writeChoice, type ChatModels } from "../shared/models";

/* Which models a person has, what is left of them, and what a chat chose (shared/models.ts, docs/workspace/07-ai.md, "Models"). */

export const vPlanMaker = v.union(v.literal("claude"), v.literal("codex"));

export const vOfferedModel = v.object({ id: v.string(), label: v.string(), levels: v.optional(v.array(v.string())), recommended: v.optional(v.boolean()) });
export const vUsedWindow = v.object({
  span: v.union(v.literal("session"), v.literal("week"), v.literal("month")),
  /** Only this family's use counts in it. */
  family: v.optional(v.string()),
  usedPercent: v.number(),
  resetsAt: v.optional(v.number()),
});
export const vSpent = v.object({ family: v.optional(v.string()), until: v.number() });

/** Added to `spectraThreads`. A choice is a short text (shared/models.ts, `readChoice`). */
export const threadModelFields = {
  models: v.optional(v.object({ main: v.optional(v.string()), helpers: v.optional(v.string()), simple: v.optional(v.string()) })),
};
const vPatched = v.optional(v.union(v.string(), v.null()));
export const vModelPatch = { main: vPatched, helpers: vPatched, simple: vPatched };

/** What the chat chose, as texts, whichever shape its row has. */
export function chatModelsOf(thread: { models?: ChatModels; runtime?: { provider: string; model?: string } }): ChatModels {
  const { main, helpers, simple } = readChatModels(thread);
  return {
    ...(main ? { main: writeChoice(main) } : {}),
    ...(helpers ? { helpers: helpers === "same" ? helpers : writeChoice(helpers) } : {}),
    ...(simple ? { simple: simple === "cheapest" ? simple : writeChoice(simple) } : {}),
  };
}

export const aiModelTables = {
  /** What a person's Claude or ChatGPT offers and has left, as its program last said: one row for each (aiModels.ts). */
  aiStandings: defineTable({
    accountId: v.id("accounts"),
    maker: vPlanMaker,
    models: v.optional(v.array(vOfferedModel)),
    modelsAt: v.optional(v.number()),
    windows: v.optional(v.array(vUsedWindow)),
    windowsAt: v.optional(v.number()),
    /** Refused for its limit, until then. */
    spent: v.optional(v.array(vSpent)),
  }).index("by_account_maker", ["accountId", "maker"]),
  /** A chat whose answer stopped because everybody who may answer is used up (limitWaits.ts): one row at most for each chat. */
  limitWaits: defineTable({
    accountId: v.id("accounts"),
    threadId: v.id("spectraThreads"),
    runId: v.id("spectraAiRuns"),
    executionId: v.string(),
    resultCardId: v.id("spectraResultCards"),
    until: v.number(),
    /** Who can answer again then, as people read it. */
    maker: v.string(),
    name: v.string(),
    /** The person pressed "Go on at 20:00". */
    on: v.boolean(),
    /** What the worker needs to go on, as with every hand-off. */
    payload: v.any(),
  })
    .index("by_thread", ["threadId"])
    .index("by_account", ["accountId"]),
  /** The list of families when it is newer than the one in the code (shared/model-families.ts): one row. */
  modelFamilies: defineTable({ list: v.string(), updatedAt: v.string(), putAt: v.number() }),
};
