import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";

/*
 * The part of sourceDeletes.ts the Library's triggers need, apart from its
 * functions so orgNodeMutation.ts can import it without a cycle.
 */

/** Back in the Library by any route (Trash, Undo, the bell): the notice has nothing left to offer. */
export async function sourceDeleteRestored(ctx: Pick<MutationCtx, "db">, workId: Id<"spectraArtifacts">) {
  const rows = await ctx.db.query("sourceDeletes").withIndex("by_work_state", (q) => q.eq("workId", workId).eq("state", "trashed")).take(5);
  const now = Date.now();
  for (const row of rows) await ctx.db.patch(row._id, { state: "restored", readAt: row.readAt ?? now, updatedAt: now });
}
