import { defineTable } from "convex/server";
import { v } from "convex/values";

const time = v.string();
/** When it runs (shared/schedules.ts), on the person's own clock. */
export const vScheduleWhen = v.union(
  v.object({ every: v.literal("once"), day: v.string(), time }),
  v.object({ every: v.literal("hours"), hours: v.number(), time }),
  v.object({ every: v.literal("day"), time }),
  v.object({ every: v.literal("week"), days: v.array(v.number()), time }),
);

export const scheduleTables = {
  /** Something Spectra does for someone at a set time (schedules.ts), five at most. */
  schedules: defineTable({
    accountId: v.id("accounts"),
    name: v.string(),
    /** What to do, in the person's words. */
    words: v.string(),
    when: vScheduleWhen,
    timeZone: v.string(),
    /** The press that made it, so the same one sent twice makes one. */
    key: v.string(),
    /** `done`: a one-off that ran. It takes no place, and goes after a while. */
    state: v.union(v.literal("on"), v.literal("paused"), v.literal("done")),
    /** Who paused it: they did, or it was left alone too long, which opening Spectra ends. */
    pausedBy: v.optional(v.union(v.literal("person"), v.literal("away"), v.literal("unopened"))),
    /** On: when it runs next. Done: when it goes. */
    nextAt: v.optional(v.number()),
    jobId: v.optional(v.id("_scheduled_functions")),
    /** The run at work now. */
    runningId: v.optional(v.id("scheduleRuns")),
    /** That run failed and is tried again then. */
    againAt: v.optional(v.number()),
    lastAt: v.optional(v.number()),
    lastEnd: v.optional(v.union(v.literal("done"), v.literal("nothing"), v.literal("failed"))),
    /** Its newest result hasn't been opened. */
    fresh: v.optional(v.boolean()),
    /** It has a result to open, new or not. */
    hasResults: v.optional(v.boolean()),
    /** Results in a row nobody opened. */
    unopened: v.number(),
    /** Artifacts its runs made, newest last: the only ones it may change. */
    made: v.optional(v.array(v.id("spectraArtifacts"))),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_account", ["accountId"])
    .index("by_state_next", ["state", "nextAt"]),

  /** One time a schedule ran, and what came of it. The last seven results are kept. */
  scheduleRuns: defineTable({
    scheduleId: v.id("schedules"),
    accountId: v.id("accounts"),
    state: v.union(v.literal("running"), v.literal("done"), v.literal("nothing"), v.literal("failed")),
    startedAt: v.number(),
    endedAt: v.optional(v.number()),
    /** Until then it is at work; past it, it was lost. */
    leaseUntil: v.optional(v.number()),
    attempts: v.number(),
    /** The app was told to begin it. One person's runs go one after another, so the others wait without this. */
    claimedAt: v.optional(v.number()),
    /** After a failed try: not before then. */
    waitUntil: v.optional(v.number()),
    /** The conversation it runs in, out of sight. It goes once the answer is kept here. */
    threadId: v.optional(v.id("spectraThreads")),
    /** The answer, with what a message keeps beside its words: artifacts, sources, small pages. */
    content: v.optional(v.string()),
    metadata: v.optional(v.any()),
    error: v.optional(v.string()),
    openedAt: v.optional(v.number()),
    /** The ordinary conversation the person took it further in. */
    continuedIn: v.optional(v.id("spectraThreads")),
  })
    .index("by_schedule", ["scheduleId", "startedAt"])
    .index("by_account", ["accountId"])
    .index("by_state_lease", ["state", "leaseUntil"]),
};
