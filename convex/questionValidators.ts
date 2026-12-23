import { v } from "convex/values";

/** What a person said to one part of a question (shared/questions.ts). Its content is checked against what was asked. */
export const vPartAnswer = v.object({
  id: v.string(),
  keys: v.optional(v.array(v.string())),
  items: v.optional(
    v.array(
      v.object({
        type: v.string(),
        id: v.string(),
        title: v.string(),
        region: v.optional(v.string()),
        words: v.optional(v.string()),
      }),
    ),
  ),
  text: v.optional(v.string()),
  day: v.optional(v.string()),
  time: v.optional(v.string()),
  amount: v.optional(v.number()),
});
