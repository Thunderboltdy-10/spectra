/*
 * First run (docs/workspace/08-first-run.md): the milestones counted once per
 * person, and the abilities whose first arrival shows a New for you card.
 * Shared by the client, which notices them, and Convex, which logs them as
 * telemetry lines (no rows, no third-party analytics).
 */

/** Abilities a person gains, each shown once as a New for you card. */
export const GAINS = ["desktop", "google", "microsoft", "notion", "school", "shared", "leader"] as const;
export type Gain = (typeof GAINS)[number];

/** First-time moments, each counted once ("Activation, counted"). */
export const MOMENTS = [
  "setup_finished",
  "first_add",
  "first_new",
  "desktop_paired",
  "first_island_message",
  "passport_stamped",
  "active_day_7",
  "active_day_28",
] as const;
export type Moment = (typeof MOMENTS)[number];

/** A moment, or a New for you card reaching the person. */
export type Milestone = Moment | `new_for_you_${Gain}`;

export function isMilestone(value: string): value is Milestone {
  if ((MOMENTS as readonly string[]).includes(value)) return true;
  return value.startsWith("new_for_you_") && (GAINS as readonly string[]).includes(value.slice("new_for_you_".length));
}
