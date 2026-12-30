/*
 * Whether the first model behind Spectra AI answers now
 * (docs/ai/HARNESS.md, "When it can't answer"). Kept by convex/modelBackends.ts,
 * used by the app server and shown to the platform's operators only.
 */

/** Why it is left alone for a while. */
export const BACKEND_REASONS = ["credit", "spend_limit", "busy", "outage", "key", "request"] as const;
export type BackendReason = (typeof BACKEND_REASONS)[number];

export type ModelBackendAnswer = { open: boolean; /** It was left alone, and whoever asked is the one to try it again. */ trying?: true };

const MINUTE = 60_000;
/** The first wait and the longest one. Each failure in a row doubles it. */
const WAITS: Record<BackendReason, { first: number; most: number }> = {
  // Somebody has to pay or change a setting, so asking often finds nothing.
  credit: { first: 15 * MINUTE, most: 60 * MINUTE },
  spend_limit: { first: 30 * MINUTE, most: 60 * MINUTE },
  key: { first: 15 * MINUTE, most: 60 * MINUTE },
  busy: { first: MINUTE, most: 15 * MINUTE },
  outage: { first: MINUTE, most: 15 * MINUTE },
  request: { first: 5 * MINUTE, most: 60 * MINUTE },
};

/** How long to leave it alone after so many failures in a row, this one counted. What the maker asks for is the least. */
export function backendWait(reason: BackendReason, failures: number, retryAfterMs = 0) {
  const { first, most } = WAITS[reason];
  return Math.max(Math.min(most, first * 2 ** Math.max(0, failures - 1)), Math.min(retryAfterMs, 6 * 60 * MINUTE));
}
