import { v } from "convex/values";

/** One change waiting in an artifact (shared/suggested-edits.ts). */
export const suggestedChange = {
  kind: v.union(v.literal("change"), v.literal("add"), v.literal("remove"), v.literal("note")),
  regionId: v.string(),
  after: v.optional(v.union(v.string(), v.null())),
  value: v.optional(v.string()),
  base: v.optional(v.string()),
  was: v.optional(v.string()),
  now: v.optional(v.string()),
  label: v.optional(v.string()),
  /** A few words on why. */
  why: v.optional(v.string()),
};

/** asked: the person wanted suggestions rather than edits. prepared: Spectra worked ahead on a work by itself. */
export const suggestedSource = v.union(v.literal("asked"), v.literal("prepared"));
