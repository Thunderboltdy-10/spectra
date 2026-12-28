import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";

/*
 * A clash asks for a choice only while Spectra and the file differ. Once both
 * hold the same revision again it was settled, whichever way: a choice made
 * for another row of the same clash, a merge, or the file changing back. The
 * same when the copy that clashed is gone from its computer (replaced by a
 * new file at the same place, deleted, left out): there is no second version
 * left to keep, so nothing is asked.
 */

type Copy = Pick<Doc<"workReplicas">, "_id" | "kind" | "state" | "revision" | "unavailableReason">;

/** Why a copy is no longer there to choose. A computer that is only switched off keeps its question. */
const GONE = new Set(["missing-on-disk", "deleted-at-source", "deleted-by-policy", "removed-by-user", "unlinked-by-user", "mount-detached", "device-revoked", "missing-awaiting-decision", "left-out"]);
const goneCopy = (copy: Copy) => copy.kind === "local" && copy.state === "unavailable" && GONE.has(copy.unavailableReason ?? "");

/** The file to read for a work with copies on several computers: one that differs from Spectra first, then the newest, and one that is gone only when there is no other. */
export function whichCopy<Row extends Copy & Pick<Doc<"workReplicas">, "payloadRef" | "updatedAt">>(replicas: readonly Row[]): Row | undefined {
  const rank = (copy: Row) => (goneCopy(copy) ? 2 : copy.state === "diverged" ? 0 : 1);
  return replicas
    .filter((replica) => replica.kind === "local" && replica.payloadRef)
    .sort((left, right) => rank(left) - rank(right) || right.updatedAt - left.updatedAt)[0];
}

/** The open conflicts that still ask for a choice. */
export function liveConflicts(conflicts: Doc<"syncConflicts">[], replicas: ReadonlyArray<Copy>) {
  const gone = new Set(replicas.filter(goneCopy).map((replica) => String(replica._id)));
  const locals = new Set(replicas.filter((replica) => replica.kind === "local").map((replica) => String(replica._id)));
  const cloud = replicas.find((replica) => replica.kind === "cloud" && replica.state === "current");
  const agreed = new Set(
    replicas
      .filter((replica) => cloud && replica.kind === "local" && replica.state === "current" && replica.revision === cloud.revision)
      .map((replica) => String(replica._id)),
  );
  return conflicts.filter((conflict) => {
    const named = conflict.replicaIds.map(String).filter((id) => locals.has(id));
    if (named.length && named.every((id) => gone.has(id))) return false;
    return !cloud || (conflict.localRevision !== cloud.revision && !conflict.replicaIds.some((id) => agreed.has(String(id))));
  });
}

/** Closes the rows nobody needs to answer any more, so "Needs you" and the counts agree with the artifact. */
async function closeAgreed(ctx: MutationCtx, workId: Id<"spectraArtifacts">, conflicts: Doc<"syncConflicts">[]) {
  const replicas = await ctx.db.query("workReplicas").withIndex("by_work", (q) => q.eq("workId", workId)).take(50);
  const live = new Set(liveConflicts(conflicts, replicas).map((conflict) => conflict._id));
  const now = Date.now();
  for (const conflict of conflicts)
    if (!live.has(conflict._id)) await ctx.db.patch(conflict._id, { state: "resolved-merged", resolutionRequestId: undefined, resolvedAt: now, updatedAt: now });
  // Spectra's own copy was marked as clashing with one that is gone: it is simply the current one again.
  const cloud = replicas.find((replica) => replica.kind === "cloud" && replica.state === "diverged");
  if (cloud && !live.size && !replicas.some((replica) => replica.kind === "local" && replica.state === "diverged"))
    await ctx.db.patch(cloud._id, { state: "current", updatedAt: now });
  return live.size;
}

export async function settleAgreedConflicts(ctx: MutationCtx, accountId: Id<"accounts">, workId: Id<"spectraArtifacts">) {
  const open = await ctx.db.query("syncConflicts")
    .withIndex("by_work_account_state", (q) => q.eq("workId", workId).eq("accountId", accountId).eq("state", "open"))
    .take(20);
  return open.length ? closeAgreed(ctx, workId, open) : 0;
}

/** A copy that differed from Spectra no longer does, or is gone: what was asked about it closes with it. */
export async function settleForCopy(ctx: MutationCtx, before: Doc<"workReplicas"> | null, after: Doc<"workReplicas"> | null) {
  const copy = after ?? before;
  if (!copy || copy.kind !== "local" || before?.state !== "diverged" || after?.state === "diverged") return;
  await settleAgreedConflicts(ctx, copy.accountId, copy.workId);
}

/** The same for everything a person has open: a look at a folder clears what an earlier write left behind. */
export async function settleAccountConflicts(ctx: MutationCtx, accountId: Id<"accounts">) {
  const open = await ctx.db.query("syncConflicts")
    .withIndex("by_account_state", (q) => q.eq("accountId", accountId).eq("state", "open"))
    .take(20);
  for (const workId of new Set(open.map((conflict) => conflict.workId)))
    await closeAgreed(ctx, workId, open.filter((conflict) => conflict.workId === workId));
}
