import { defineTable } from "convex/server";
import { v } from "convex/values";

export const vJobKind = v.union(v.literal("build"), v.literal("python"), v.literal("draw"), v.literal("export"), v.literal("print"));
export const vJobRead = v.object({ title: v.string(), id: v.optional(v.string()) });
/** A picture the AI looked at: one of the files of its run. */
export const vRanPicture = v.object({ title: v.string(), id: v.id("spectraRunAttachments") });
export const vJobFile = v.object({ name: v.string(), mediaType: v.string(), storageId: v.id("_storage") });

export const deviceJobTables = {
  /** A job a run asked the person's own device to do (deviceJobs.ts). Gone within the hour. */
  deviceJobs: defineTable({
    accountId: v.id("accounts"),
    /** The run and call it is for: the same call asked twice is one job. */
    key: v.string(),
    kind: vJobKind,
    /** What it is, for the person: "Graph of *Titration*". */
    title: v.string(),
    /** JSON, as the kind reads it. */
    input: v.string(),
    threadId: v.optional(v.string()),
    state: v.union(v.literal("waiting"), v.literal("doing"), v.literal("done"), v.literal("failed"), v.literal("stopped")),
    /** Counts each time it is taken. Only who took it last may answer. */
    turn: v.number(),
    holder: v.optional(v.string()),
    /** The device that did it, by name. */
    where: v.optional(v.string()),
    /** The page at work was last heard from. */
    heardAt: v.optional(v.number()),
    startedAt: v.optional(v.number()),
    endedAt: v.optional(v.number()),
    /** JSON, as the device answered it. Data from outside: read by its kind before use. */
    answer: v.optional(v.string()),
    error: v.optional(v.string()),
    /** It is over by then, whatever happens. */
    until: v.number(),
    createdAt: v.number(),
  })
    .index("by_account_state", ["accountId", "state"])
    .index("by_account_key", ["accountId", "key"])
    .index("by_created", ["createdAt"]),

  /** What went to the device for a job, and what came back. */
  deviceJobFiles: defineTable({
    jobId: v.id("deviceJobs"),
    accountId: v.id("accounts"),
    way: v.union(v.literal("in"), v.literal("out")),
    name: v.string(),
    mediaType: v.string(),
    bytes: v.number(),
    storageId: v.id("_storage"),
  })
    .index("by_job", ["jobId", "way"])
    .index("by_account", ["accountId"])
    .index("by_storage", ["storageId"]),

  /**
   * What Spectra ran by itself (ran.ts): Python, drawing, exports, commands on the
   * computer, background work. For the list in Settings, 30 days.
   */
  ran: defineTable({
    accountId: v.id("accounts"),
    key: v.string(),
    kind: v.union(vJobKind, v.literal("command"), v.literal("background"), v.literal("look")),
    title: v.string(),
    ok: v.boolean(),
    /** The device or place it ran on, by name. */
    where: v.optional(v.string()),
    code: v.optional(v.string()),
    /** The language of `code`, for its colours. */
    language: v.optional(v.string()),
    read: v.optional(v.array(vJobRead)),
    /** What came out, in words. */
    out: v.optional(v.string()),
    error: v.optional(v.string()),
    pictures: v.optional(v.array(vRanPicture)),
    ms: v.optional(v.number()),
    threadId: v.optional(v.string()),
    at: v.number(),
  })
    .index("by_account_at", ["accountId", "at"])
    .index("by_account_key", ["accountId", "key"])
    .index("by_at", ["at"]),
};
