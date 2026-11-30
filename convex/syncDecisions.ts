import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { mutation, query } from "./functions";
import { getAuthenticatedActor, getOptionalAuthenticatedActor } from "./identityShared";
import {
  answerFromStored,
  storedDecision,
  type DecisionOperation,
  type DeleteAnswer,
  type FolderDecisions,
  type MoveInAnswer,
  type MoveOutAnswer,
} from "../shared/sync-protocol";

/*
 * First-time answers (docs/workspace/02-sync.md, "First-time questions"):
 * asked once per synced folder, at the moment a choice first matters, and
 * changed later in its Sync settings. One row per folder and operation in
 * `syncStructureDecisions`. A delete towards the source needs one of these
 * rows; without it the delete waits for the question.
 */

type Reader = Pick<QueryCtx, "db">;
export type DecisionScope = { kind: "mount" | "folder" | "item" | "account"; id: string };

const operation = v.union(v.literal("delete"), v.literal("move-out"), v.literal("move-in"));
const answer = v.union(
  v.literal("both"), v.literal("spectra-only"), v.literal("ask"),
  v.literal("keep-synced"), v.literal("move"), v.literal("copy"),
  v.literal("put"), v.literal("keep"),
);

const ANSWERS: Record<DecisionOperation, readonly string[]> = {
  delete: ["both", "spectra-only", "ask"],
  "move-out": ["keep-synced", "move", "copy"],
  "move-in": ["put", "keep"],
};

function rowAt(ctx: Reader, accountId: Id<"accounts">, scope: DecisionScope, op: DecisionOperation) {
  return ctx.db.query("syncStructureDecisions")
    .withIndex("by_account_scope_direction", (q) =>
      q.eq("accountId", accountId).eq("scopeKind", scope.kind).eq("scopeId", scope.id).eq("direction", "spectra-to-disk").eq("operation", op))
    .unique();
}

/** The nearest recorded answer for one operation, from the folder outwards. */
export async function recordedAnswer(ctx: Reader, accountId: Id<"accounts">, scopes: readonly DecisionScope[], op: DecisionOperation) {
  for (const scope of scopes) {
    const row = await rowAt(ctx, accountId, scope, op);
    if (row) return answerFromStored(op, row);
  }
  return null;
}

/** All three answers for a synced folder, as the protocol reads them. */
export async function folderDecisions(ctx: Reader, accountId: Id<"accounts">, scopes: readonly DecisionScope[]): Promise<FolderDecisions> {
  const [del, out, into] = await Promise.all([
    recordedAnswer(ctx, accountId, scopes, "delete"),
    recordedAnswer(ctx, accountId, scopes, "move-out"),
    recordedAnswer(ctx, accountId, scopes, "move-in"),
  ]);
  return {
    ...(del ? { delete: del as DeleteAnswer } : {}),
    ...(out ? { moveOut: out as MoveOutAnswer } : {}),
    ...(into ? { moveIn: into as MoveInAnswer } : {}),
  };
}

export async function recordAnswer(ctx: Pick<MutationCtx, "db">, accountId: Id<"accounts">, scope: DecisionScope, op: DecisionOperation, value: string) {
  if (!ANSWERS[op].includes(value)) throw new Error("SYNC_DECISION_INVALID");
  const stored = storedDecision(op, value as DeleteAnswer | MoveOutAnswer | MoveInAnswer);
  const now = Date.now();
  const existing = await rowAt(ctx, accountId, scope, op);
  const fields = { action: stored.action, answer: stored.answer, ask: stored.ask || undefined, updatedAt: now };
  if (existing) await ctx.db.patch(existing._id, fields);
  else await ctx.db.insert("syncStructureDecisions", {
    accountId, scopeKind: scope.kind, scopeId: scope.id, direction: "spectra-to-disk", operation: op, ...fields, createdAt: now,
  });
}

async function ownedMount(ctx: Reader, accountId: Id<"accounts">, mountId: Id<"bridgeMounts">) {
  const mount = await ctx.db.get(mountId);
  if (!mount || mount.accountId !== accountId || mount.state === "revoked") throw new Error("MOUNT_NOT_FOUND");
  return mount;
}

/** A synced folder's answers, for its Sync settings. Unanswered ones are null. */
export const forFolder = query({
  args: { mountId: v.id("bridgeMounts") },
  handler: async (ctx, { mountId }) => {
    const actor = await getOptionalAuthenticatedActor(ctx);
    if (!actor) return null;
    const mount = await ctx.db.get(mountId);
    if (!mount || mount.accountId !== actor.accountId) return null;
    const decisions = await folderDecisions(ctx, actor.accountId, [{ kind: "mount", id: String(mountId) }]);
    return { delete: decisions.delete ?? null, moveOut: decisions.moveOut ?? null, moveIn: decisions.moveIn ?? null };
  },
});

/** The person answered a first-time question, or changed it in Sync settings. */
export const answer_ = mutation({
  args: { mountId: v.id("bridgeMounts"), operation, answer },
  handler: async (ctx, args) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) throw new Error("AUTH_ACCOUNT_REQUIRED");
    await ownedMount(ctx, actor.accountId, args.mountId);
    await recordAnswer(ctx, actor.accountId, { kind: "mount", id: String(args.mountId) }, args.operation, args.answer);
    return { recorded: true };
  },
});

export { answer_ as answer };
