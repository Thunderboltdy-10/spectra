import { onlyServer, vServerMark } from "./fromServer";
import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { query } from "./functions";
import { mutation } from "./orgNodeMutation";
import { requireSpectraActor } from "./spectraShared";
import { SESSIONS_KEPT, sessionsOf, vAgentMode, vAgentProject, vAgentSession } from "./agentSessionSchema";

/*
 * Where a thread's conversation with Codex or Claude is kept, and which project
 * it works in (docs/workspace/12-code.md). The program's own copy of the words
 * is on the person's computer; nothing of it is stored here.
 */

async function ownThread(ctx: Parameters<typeof requireSpectraActor>[0], threadId: Id<"spectraThreads">) {
  const actor = await requireSpectraActor(ctx);
  const thread = await ctx.db.get(threadId);
  if (!thread || thread.ownerAccountId !== actor.accountId || thread.schoolId !== actor.schoolId || thread.status === "deleted")
    throw new Error("Thread not found");
  return thread;
}

/**
 * Kept by the run that talks to the program. Each AI that has answered in a
 * thread keeps its own, so it goes on where it was when it is asked again.
 * Null: none of them is gone on with.
 */
export const record = mutation({
  args: { ...vServerMark, threadId: v.id("spectraThreads"), runId: v.id("spectraAiRuns"), session: v.union(vAgentSession, v.null()) },
  handler: async (ctx, args) => {
    await onlyServer("agentSessions:record", args.server);
    const thread = await ownThread(ctx, args.threadId);
    // An older run that ends late never speaks over a newer one.
    if (thread.lastRunId && thread.lastRunId !== args.runId) return { kept: false };
    const { session } = args;
    const others = session ? sessionsOf(thread).filter((each) => each.provider !== session.provider || each.computerId !== session.computerId) : [];
    await ctx.db.patch(thread._id, { agentSessions: session ? [session, ...others].slice(0, SESSIONS_KEPT) : undefined, agentSession: undefined });
    return { kept: true };
  },
});

export const setAgentProject = mutation({
  args: { ...vServerMark, threadId: v.id("spectraThreads"), project: v.union(vAgentProject, v.null()) },
  handler: async (ctx, args) => {
    await onlyServer("agentSessions:setAgentProject", args.server);
    const thread = await ownThread(ctx, args.threadId);
    await ctx.db.patch(thread._id, { agentProject: args.project ? { ...args.project, name: args.project.name.trim().slice(0, 120) } : undefined });
    return null;
  },
});

export const setAgentMode = mutation({
  args: { ...vServerMark, threadId: v.id("spectraThreads"), mode: vAgentMode },
  handler: async (ctx, args) => {
    await onlyServer("agentSessions:setAgentMode", args.server);
    const thread = await ownThread(ctx, args.threadId);
    await ctx.db.patch(thread._id, { agentMode: args.mode });
    return null;
  },
});

/** The computer the project of a thread is on: the one opened in it, or the one the thread is about. */
export const computerOf = query({
  args: { threadId: v.id("spectraThreads") },
  handler: async (ctx, args) => {
    const thread = await ownThread(ctx, args.threadId);
    if (thread.agentProject) return thread.agentProject.computerId ?? null;
    const unit = thread.workUnitId ? await ctx.db.get(thread.workUnitId) : null;
    return unit?.code?.place?.computerId ?? null;
  },
});

/** What still has to be deleted on their computers. */
export const forgets = query({
  args: {},
  handler: async (ctx) => {
    const actor = await requireSpectraActor(ctx);
    const rows = await ctx.db.query("agentForgets").withIndex("by_owner", (q) => q.eq("ownerAccountId", actor.accountId)).take(50);
    return rows.map((row) => ({ id: row._id, threadId: row.threadId, computerId: row.computerId }));
  },
});

export const forgotten = mutation({
  args: { ids: v.array(v.id("agentForgets")) },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    for (const id of args.ids.slice(0, 50)) {
      const row = await ctx.db.get(id);
      if (row?.ownerAccountId === actor.accountId) await ctx.db.delete(id);
    }
    return null;
  },
});
