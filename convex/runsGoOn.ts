import type { Doc } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { lastRunEventSequence } from "./spectraRunProjection";
import { SPECTRA_RUN_LEASE_DURATION_MS } from "../src/features/spectra/ai/run-lease";

/*
 * A run that ended before it was done goes on in the same execution: from its
 * saved transcript, with every operation it made still its own, so nothing is
 * done twice and one Undo takes all of it back.
 */

type Run = Doc<"spectraAiRuns">;

/** Whether this execution's transcript is there to go on from. */
export async function canGoOn(ctx: QueryCtx | MutationCtx, run: Run) {
  if (!run.executionId || (run.status !== "failed" && run.status !== "cancelled")) return false;
  const checkpoint = await ctx.db.query("spectraHarnessCheckpoints").withIndex("by_run", (q) => q.eq("runId", run._id)).unique();
  return checkpoint?.executionId === run.executionId && Array.isArray((checkpoint.state as { messages?: unknown } | null)?.messages);
}

/** Puts it back in line, as it was. Who calls sends it to a worker (mode "retry"). */
export async function backInLine(ctx: MutationCtx, run: Run, said: { title: string; retryKey?: string }) {
  const now = Date.now();
  const sequence = (await lastRunEventSequence(ctx, run)) + 1;
  const attempt = (run.attemptCount ?? 1) + 1;
  await ctx.db.patch(run._id, {
    status: "queued",
    finalSummary: undefined,
    error: undefined,
    completedAt: undefined,
    attemptCount: attempt,
    // The page tells one try from the next by this; the execution stays.
    attemptId: `${run.executionId}#${attempt}`,
    outcome: "proposed",
    ...(said.retryKey ? { lastRetryKey: said.retryKey } : {}),
    phase: "created",
    heartbeatAt: now,
    workerId: undefined,
    leaseExpiresAt: now + SPECTRA_RUN_LEASE_DURATION_MS,
    approval: undefined,
    recoveryState: undefined,
    retryable: undefined,
    preservedPartial: undefined,
    // What was spent is counted already, under the worker that spent it.
    usage: undefined,
    changeNow: undefined,
    eventSequence: sequence,
    updatedAt: now,
  });
  await ctx.db.insert("spectraRunEvents", {
    runId: run._id,
    executionId: run.executionId!,
    sequence,
    type: "attempt_started",
    payload: { type: "attempt_started", runId: run._id, attempt },
    createdAt: now,
  });
  const cards = await ctx.db.query("spectraResultCards").withIndex("by_run", (q) => q.eq("runId", run._id)).collect();
  for (const card of cards) await ctx.db.patch(card._id, { status: "queued", variant: "status", title: said.title, summary: "", actions: [], hiddenAt: undefined, updatedAt: now });
  const tabs = await ctx.db.query("spectraRunTabs").withIndex("by_account_run", (q) => q.eq("ownerAccountId", run.ownerAccountId).eq("runId", run._id)).collect();
  for (const tab of tabs) await ctx.db.patch(tab._id, { hiddenAt: undefined, updatedAt: now });
  return { resultCardId: cards[0]?._id };
}
