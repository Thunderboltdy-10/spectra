import "server-only";
import { convexMutation } from "@/lib/convex-server";
import { insideRunUsageLedger, runUsageSnapshot, withSideUsageLedger } from "./run-usage";

/*
 * Model work outside a run: the morning brief, sorting mail, marking a quiz,
 * building and testing an agent, a note told to Memory. It is part of the
 * person's month like their runs (docs/workspace/06-data.md, "AI"), reported
 * once when the work ends, however it ends.
 */

/**
 * Runs the work and adds what it spent to the signed-in person's month. Inside
 * a Spectra run the run already counts it, unless the work settles its own
 * tokens (`apart`), as an agent's checks do.
 */
export async function countedSideWork<T>(task: () => Promise<T>, options: { apart?: boolean } = {}): Promise<T> {
  if (insideRunUsageLedger() && !options.apart) return task();
  return withSideUsageLedger(async () => {
    try {
      return await task();
    } finally {
      await report();
    }
  });
}

/** The work is done either way: a report that fails is not the person's problem. */
async function report() {
  const usage = runUsageSnapshot();
  if (!usage) return;
  // What docs/workspace/06-data.md says side work costs was read from here.
  if (process.env.NODE_ENV === "development") console.info("[spectra:side-work]", JSON.stringify(usage));
  try {
    await convexMutation("aiCost:recordSideWork", { usage });
  } catch (error) {
    console.warn("[spectra.ai.side_work.meter_failed]", { reason: error instanceof Error ? error.message.slice(0, 160) : "unknown" });
  }
}

/** For work that can go on without AI: whether it may use it now. Yes when that can't be read. */
export const mayUseAi = () => convexMutation<object, boolean>("aiCost:beginSideWork", {}).catch(() => true);
