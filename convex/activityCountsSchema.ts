import { defineTable } from "convex/server";
import { v } from "convex/values";

/** What a person did with Spectra, as counts (activityCounts.ts, shared/activity-counts.ts). */
export const activityCountTables = {
  /** One month of a person, a day to an entry. */
  activityMonths: defineTable({
    accountId: v.id("accounts"),
    month: v.string(),
    days: v.array(v.object({
      day: v.string(),
      hours: v.number(),
      here: v.optional(v.boolean()),
      made: v.optional(v.array(v.object({ type: v.string(), count: v.number() }))),
      helpers: v.optional(v.number()),
    })),
  }).index("by_account_month", ["accountId", "month"]),
  /** When counting began for them, and whether what there was before is in. */
  activityStarts: defineTable({
    accountId: v.id("accounts"),
    since: v.number(),
    ready: v.optional(v.boolean()),
  }).index("by_account", ["accountId"]),
};
