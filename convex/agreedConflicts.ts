import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";

/*
 * A clash asks for a choice only while Spectra and the file differ. Once both
 * hold the same revision again it was settled, whichever way: a choice made
 * for another row of the same clash, a merge, or the file changing back.
 */

/** The open conflicts that still ask for a choice. */
export function liveConflicts(
  conflicts: Doc<"syncConflicts">[],
  replicas: ReadonlyArray<Pick<Doc<"workReplicas">, "_id" | "kind" | "state" | "revision">>,
) {
  const cloud = replicas.find((replica) => replica.kind === "cloud" && replica.state === "current");
  if (!cloud) return conflicts;
  const agreed = new Set(
    replicas
      .filter((replica) => replica.kind === "local" && replica.state === "current" && replica.revision === cloud.revision)
      .map((replica) => String(replica._id)),
  );
  return conflicts.filter(
    (conflict) => conflict.localRevision !== cloud.revision && !conflict.replicaIds.some((id) => agreed.has(String(id))),
  );
}

/** Closes the rows nobody needs to answer any more, so "Needs you" and the counts agree with the artifact. */
async function closeAgreed(ctx: MutationCtx, workId: Id<"spectraArtifacts">, conflicts: Doc<"syncConflicts">[]) {
  const replicas = await ctx.db.query("workReplicas").withIndex("by_work", (q) => q.eq("workId", workId)).take(50);
  const live = new Set(liveConflicts(conflicts, replicas).map((conflict) => conflict._id));
  const now = Date.now();
  for (const conflict of conflicts)
    if (!live.has(conflict._id)) await ctx.db.patch(conflict._id, { state: "resolved-merged", resolutionRequestId: undefined, resolvedAt: now, updatedAt: now });
}

export async function settleAgreedConflicts(ctx: MutationCtx, accountId: Id<"accounts">, workId: Id<"spectraArtifacts">) {
  const open = await ctx.db.query("syncConflicts")
    .withIndex("by_work_account_state", (q) => q.eq("workId", workId).eq("accountId", accountId).eq("state", "open"))
    .take(20);
  if (open.length) await closeAgreed(ctx, workId, open);
}

/** The same for everything a person has open: a look at a folder clears what an earlier write left behind. */
export async function settleAccountConflicts(ctx: MutationCtx, accountId: Id<"accounts">) {
  const open = await ctx.db.query("syncConflicts")
    .withIndex("by_account_state", (q) => q.eq("accountId", accountId).eq("state", "open"))
    .take(20);
  for (const workId of new Set(open.map((conflict) => conflict.workId)))
    await closeAgreed(ctx, workId, open.filter((conflict) => conflict.workId === workId));
}
