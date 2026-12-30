import type { Id } from "./_generated/dataModel";
import type { DatabaseWriter } from "./_generated/server";

/** Drops what was written down of messages since `since`, or all of it: they changed, or went. */
export async function dropWrittenDown(ctx: { db: DatabaseWriter }, threadId: Id<"spectraThreads">, since = 0) {
  const rows = await ctx.db.query("spectraThreadHistory").withIndex("by_thread", (q) => q.eq("threadId", threadId).gte("through", since)).collect();
  for (const row of rows) await ctx.db.delete(row._id);
  // The same as its model was sent it (spectraTalks.ts).
  const talks = await ctx.db.query("spectraTalks").withIndex("by_thread", (q) => q.eq("threadId", threadId).gte("through", since)).collect();
  for (const row of talks) await ctx.db.delete(row._id);
  return rows.length + talks.length;
}
