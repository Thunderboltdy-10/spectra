import { defineTable } from "convex/server";
import { v } from "convex/values";

/** What Spectra does for someone by itself (backgroundWork.ts). */
export const vWorkKind = v.union(v.literal("brief"), v.literal("prepare"), v.literal("look"), v.literal("mail"), v.literal("finished"));

export const backgroundTables = {
  /** One row per person and kind: whether there is something new to go through, and when it is gone through. */
  backgroundWork: defineTable({
    accountId: v.id("accounts"),
    kind: vWorkKind,
    /** `waiting`: runs at `dueAt`. `running`: until `leaseUntil`. `resting`: news came while they were away; it waits for them. */
    state: v.union(v.literal("idle"), v.literal("waiting"), v.literal("running"), v.literal("resting")),
    dueAt: v.optional(v.number()),
    jobId: v.optional(v.id("_scheduled_functions")),
    /** When the news this run is for began to come in. */
    since: v.optional(v.number()),
    /** It can wait until they come: opening Spectra runs it at once. */
    patient: v.optional(v.boolean()),
    /** Unread emails since the last run. */
    unread: v.optional(v.number()),
    /** Whoever runs it, so a run that was given up on can't end the one after it. */
    lease: v.optional(v.string()),
    /** This run has asked the AI already, and is counted for today. */
    counted: v.optional(v.boolean()),
    leaseUntil: v.optional(v.number()),
    /** News that came while it ran: it runs once more, then. */
    again: v.optional(v.object({ dueAt: v.number(), patient: v.boolean() })),
    /** What the last run read, as a mark: the same again needs no AI. */
    mark: v.optional(v.string()),
    /** Taken off the calendar or finished since the last run: what was suggested for it goes. */
    gone: v.optional(v.array(v.string())),
    /** The day it counts ("YYYY-MM-DD", UTC), with its runs that asked the AI and every start. */
    day: v.string(),
    runs: v.number(),
    starts: v.number(),
    /** Too many that day: it stops until the next one. */
    stopped: v.optional(v.boolean()),
    failures: v.optional(v.number()),
    /** The app has turned it away since then: the wait grows from there. */
    refusedSince: v.optional(v.number()),
    lastError: v.optional(v.string()),
    ranAt: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_account_kind", ["accountId", "kind"])
    .index("by_state_due", ["state", "dueAt"])
    .index("by_state_lease", ["state", "leaseUntil"]),

  /** The half hours someone opened Spectra in, over the last weeks (shared/background-work.ts). */
  openings: defineTable({
    accountId: v.id("accounts"),
    timeZone: v.string(),
    days: v.array(v.object({ day: v.string(), slots: v.array(v.number()) })),
    /** The last visit's latest sign of life. */
    at: v.number(),
  }).index("by_account", ["accountId"]),
};
