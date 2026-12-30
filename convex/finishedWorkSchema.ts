import { defineTable } from "convex/server";
import { v } from "convex/values";

export const finishedWorkTables = {
  /** What was done in a work, written once when it is finished (finishedWorks.ts). It is part of what Spectra remembers. */
  finishedWorks: defineTable({
    ownerAccountId: v.id("accounts"),
    workUnitId: v.id("workUnits"),
    finishedAt: v.number(),
    /** Two or three sentences. Not there until they are written. */
    words: v.optional(v.string()),
    /** When Spectra last set about writing them, and how often, so one that keeps failing is left alone. */
    askedAt: v.optional(v.number()),
    asks: v.optional(v.number()),
  })
    .index("by_owner_finished", ["ownerAccountId", "finishedAt"])
    .index("by_work", ["workUnitId"]),
};
