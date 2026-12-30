import type { Doc } from "./_generated/dataModel";
import type { DatabaseWriter } from "./_generated/server";
import type { Scheduler } from "convex/server";
import { internal } from "./_generated/api";
import { sessionsOf } from "./agentSessionSchema";

/** A deleted thread takes its conversations on the person's computers with it, now or when each is next on. */
export async function forgetWithThread(ctx: { db: DatabaseWriter; scheduler: Scheduler }, before: Doc<"spectraThreads"> | null | undefined, after: Doc<"spectraThreads"> | null | undefined) {
  const computers = new Set((before ? sessionsOf(before) : []).map((session) => session.computerId));
  if (!before || !computers.size || (after && after.status !== "deleted") || before.status === "deleted") return;
  for (const computerId of computers) await ctx.db.insert("agentForgets", { ownerAccountId: before.ownerAccountId, threadId: String(before._id), computerId, at: Date.now() });
  const owner = await ctx.db.get(before.ownerAccountId);
  if (owner?.clerkId) await ctx.scheduler.runAfter(0, internal.executionScheduler.dispatchAgentForgets, { actorClerkId: owner.clerkId });
}
