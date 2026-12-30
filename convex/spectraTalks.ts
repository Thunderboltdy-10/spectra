import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { mutation, query } from "./functions";
import { requireSpectraActor } from "./spectraShared";
import { TALK_KEPT_MS, TALK_PIECE_BYTES, TALK_PIECES } from "../shared/talks";

/*
 * A chat of Spectra AI as its model was sent it, so the next message goes on
 * from there and the model's reasoning with it (docs/ai/HARNESS.md, "The kept
 * talk"). The app server locks it with a key Convex never has, and only the
 * app server can open it: here it is bytes. It is a copy of what the thread
 * says, so it can go at any time; the next message then starts from the
 * thread's own words.
 */

const SWEEP = 60;

async function ownThread(ctx: QueryCtx | MutationCtx, threadId: Id<"spectraThreads">) {
  const actor = await requireSpectraActor(ctx);
  const thread = await ctx.db.get(threadId);
  if (!thread || thread.ownerAccountId !== actor.accountId || thread.schoolId !== actor.schoolId || thread.status === "deleted") throw new Error("Thread not found");
  return thread;
}

export const load = query({
  args: { threadId: v.id("spectraThreads") },
  handler: async (ctx, { threadId }): Promise<Array<{ seq: number; part: number; parts: number; through: number; sealed: ArrayBuffer }>> => {
    const thread = await ownThread(ctx, threadId);
    const rows = await ctx.db.query("spectraTalks").withIndex("by_thread", (q) => q.eq("threadId", thread._id)).take(TALK_PIECES);
    return rows.map(({ seq, part, parts, through, sealed }) => ({ seq, part, parts, through, sealed }));
  },
});

/** What an answer added, after segment `after`; anything kept past that goes. No pieces and `after` -1: nothing is kept any more. */
export const save = mutation({
  args: { threadId: v.id("spectraThreads"), runId: v.id("spectraAiRuns"), after: v.number(), pieces: v.array(v.bytes()) },
  handler: async (ctx, args): Promise<{ kept: boolean }> => {
    const thread = await ownThread(ctx, args.threadId);
    // An older run that ends late never speaks over a newer one.
    if (thread.lastRunId && thread.lastRunId !== args.runId) return { kept: false };
    const rows = await ctx.db.query("spectraTalks").withIndex("by_thread", (q) => q.eq("threadId", thread._id)).collect();
    const stays = rows.filter((row) => row.seq <= args.after);
    // What it goes on from has to be here still: the chat may have been taken back meanwhile.
    const goesOn = args.after < 0 || stays.some((row) => row.seq === args.after);
    const fits = stays.length + args.pieces.length <= TALK_PIECES && args.pieces.every((piece) => piece.byteLength <= TALK_PIECE_BYTES);
    const keep = goesOn && fits && args.pieces.length > 0;
    for (const row of keep ? rows.filter((each) => each.seq > args.after) : rows) await ctx.db.delete(row._id);
    if (!keep) return { kept: false };
    const through = Date.now();
    for (const [part, sealed] of args.pieces.entries())
      await ctx.db.insert("spectraTalks", {
        threadId: thread._id,
        ownerAccountId: thread.ownerAccountId,
        ...(thread.schoolId ? { schoolId: thread.schoolId } : {}),
        seq: args.after + 1,
        part,
        parts: args.pieces.length,
        through,
        sealed,
      });
    return { kept: true };
  },
});

/** Chats nobody went on with for a month. One still in use is written anew before its first piece is that old (talk-store.ts). */
export async function sweepTalks(ctx: MutationCtx, now: number) {
  const before = now - TALK_KEPT_MS;
  const rows = await ctx.db.query("spectraTalks").withIndex("by_through", (q) => q.lt("through", before)).take(SWEEP);
  let removed = 0;
  for (const row of rows) {
    await ctx.db.delete(row._id);
    removed += 1;
  }
  return { removed, more: rows.length === SWEEP };
}
