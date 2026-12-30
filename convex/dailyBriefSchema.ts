import { v } from "convex/values";

/*
 * One thing the morning brief proposes (src/features/spectra/today/daily-brief.ts,
 * BriefSuggestion): what to make, ask, open or add, and whether it was done.
 */
export const briefSuggestionValidator = v.object({
  kind: v.union(v.literal("make"), v.literal("ask"), v.literal("open"), v.literal("task"), v.literal("add"), v.literal("reply")),
  title: v.string(),
  why: v.string(),
  prompt: v.optional(v.string()),
  workType: v.optional(v.string()),
  targetId: v.optional(v.string()),
  workUnitId: v.optional(v.string()),
  task: v.optional(
    v.object({
      title: v.string(),
      notes: v.optional(v.string()),
      dueDay: v.optional(v.string()),
      dueTime: v.optional(v.string()),
      estimateMinutes: v.optional(v.number()),
      steps: v.optional(v.array(v.string())),
    }),
  ),
  steps: v.optional(v.array(v.string())),
  done: v.optional(v.boolean()),
  doneId: v.optional(v.string()),
});

/** The Sunday review (WeekReview in daily-brief.ts): the week that ended and what the next one is for. */
export const weekReviewFields = {
  /** The Monday, "YYYY-MM-DD", the reviewed week began. */
  week: v.string(),
  done: v.string(),
  made: v.array(v.object({ id: v.string(), title: v.string(), type: v.optional(v.string()) })),
  goals: v.array(
    v.object({
      title: v.string(),
      why: v.string(),
      dueDay: v.optional(v.string()),
      first: v.optional(v.string()),
      uses: v.optional(v.array(v.string())),
      /** The work it is, once it is one. */
      workUnitId: v.optional(v.string()),
      /** They took it on for the week. */
      taken: v.optional(v.boolean()),
    }),
  ),
};

/** Deadlines the student told Spectra are done, cancelled or not theirs (BriefSettled): Home stops counting them. */
export const briefSettledValidator = v.array(v.object({ id: v.string(), title: v.string() }));
