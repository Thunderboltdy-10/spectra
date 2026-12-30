import { onlyServer, vServerMark } from "./fromServer";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { assertAiAllowance } from "./aiCost";
import { query } from "./functions";
import { getAuthenticatedActor } from "./identityShared";
import { internalMutation, mutation } from "./orgNodeMutation";
import { backInLine, canGoOn } from "./runsGoOn";
import { assertRunAdmission } from "./spectraRuns";

/*
 * Everybody who may answer a chat is used up. The answer stands where it
 * stopped, the chat says when somebody can go on, and "Go on at 20:00" lets it go
 * on by itself at that moment, once (docs/workspace/07-ai.md, "When a limit is
 * reached"). A new message in the chat ends the wait.
 */

/** The programs' clocks and ours differ a little, and a plan is not always open on the second. */
const A_LITTLE_LATER_MS = 30_000;

async function own(ctx: QueryCtx | MutationCtx, threadId: Id<"spectraThreads">) {
  const actor = await getAuthenticatedActor(ctx);
  const thread = await ctx.db.get(threadId);
  if (!actor || !thread || thread.ownerAccountId !== actor._id || thread.status === "deleted") throw new Error("Thread not found");
  const wait = await ctx.db.query("limitWaits").withIndex("by_thread", (q) => q.eq("threadId", threadId)).first();
  return { actor, thread, wait };
}

/** Its answer is still the chat's last word, and still where it stopped. */
async function stands(ctx: QueryCtx | MutationCtx, wait: Doc<"limitWaits">) {
  const [thread, run] = await Promise.all([ctx.db.get(wait.threadId), ctx.db.get(wait.runId)]);
  return thread && thread.status !== "deleted" && thread.lastRunId === wait.runId && run?.status === "failed" && run.executionId === wait.executionId ? run : null;
}

/** An answer stopped because nobody is left. */
export const begin = mutation({
  args: {
    ...vServerMark,
    runId: v.id("spectraAiRuns"),
    executionId: v.string(),
    resultCardId: v.id("spectraResultCards"),
    until: v.number(),
    maker: v.string(),
    name: v.string(),
    payload: v.any(),
  },
  handler: async (ctx, args) => {
    await onlyServer("limitWaits:begin", args.server);
    const { server: _server, ...row } = args;
    const run = await ctx.db.get(args.runId);
    if (!run?.threadId || run.executionId !== args.executionId) return null;
    const { actor, wait } = await own(ctx, run.threadId);
    if (run.ownerAccountId !== actor._id) throw new Error("AI run not found");
    if (wait) await ctx.db.delete(wait._id);
    const waitId = await ctx.db.insert("limitWaits", { ...row, name: args.name.slice(0, 80), accountId: actor._id, threadId: run.threadId, on: false });
    // One look at that moment does both: it goes on, or the wait is over and forgotten.
    await ctx.scheduler.runAt(Math.max(Date.now(), args.until + A_LITTLE_LATER_MS), internal.limitWaits.over, { waitId });
    return null;
  },
});

/** What the chat waits for, or null. */
export const forThread = query({
  args: { threadId: v.id("spectraThreads") },
  handler: async (ctx, { threadId }): Promise<{ until: number; maker: string; name: string; going: boolean } | null> => {
    const { wait } = await own(ctx, threadId);
    return wait && (await stands(ctx, wait)) ? { until: wait.until, maker: wait.maker, name: wait.name, going: wait.on } : null;
  },
});

/** "Go on at 20:00", and taking that back. */
export const goOnThen = mutation({
  args: { threadId: v.id("spectraThreads"), on: v.boolean() },
  handler: async (ctx, { threadId, on }) => {
    const { wait } = await own(ctx, threadId);
    if (!wait || !(await stands(ctx, wait))) return { going: false };
    if (wait.on !== on) await ctx.db.patch(wait._id, { on });
    return { going: on };
  },
});

export const over = internalMutation({
  args: { waitId: v.id("limitWaits") },
  handler: async (ctx, { waitId }) => {
    const wait = await ctx.db.get(waitId);
    if (!wait) return null;
    await ctx.db.delete(waitId);
    const run = wait.on ? await stands(ctx, wait) : null;
    const account = run && (await ctx.db.get(wait.accountId));
    if (!run || !account?.clerkId || !(await canGoOn(ctx, run))) return null;
    const now = Date.now();
    try {
      await assertAiAllowance(ctx, wait.accountId, now);
      await assertRunAdmission(ctx, wait.accountId, now);
    } catch {
      // The answer stays where it is, with its "Try again".
      return null;
    }
    const { resultCardId = wait.resultCardId } = await backInLine(ctx, run, { title: "Going on" });
    await ctx.scheduler.runAfter(0, internal.executionScheduler.dispatchSpectraRun, {
      actorClerkId: account.clerkId,
      runId: wait.runId,
      resultCardId,
      executionId: wait.executionId,
      payload: wait.payload,
    });
    return null;
  },
});
