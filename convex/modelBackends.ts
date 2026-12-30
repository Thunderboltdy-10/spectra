import { v } from "convex/values";
import { writeAuditEvent } from "./auditShared";
import { internalMutation, internalQuery, mutation, query } from "./functions";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { resolveActorContext } from "./identityShared";
import { BACKEND_REASONS, backendWait, type BackendReason, type ModelBackendAnswer } from "../shared/model-backend";

/*
 * Whether the first model behind Spectra AI answers now (docs/ai/HARNESS.md,
 * "When it can't answer"). When its credit is used, a limit is reached or it
 * is down, every worker leaves it alone for a while and answers with the
 * other one. When the while is over, one worker tries it; the rest wait for
 * how that goes. Only the app server's signed door (cloudGateway.ts) gets
 * here, and only the platform's operators see it.
 */

/** How long the one that tries has before another may. */
const TRYING_MS = 2 * 60_000;
/** This many requests it didn't take within this time are more than one odd request. */
const REFUSALS = { count: 3, withinMs: 10 * 60_000 };

const vReason = v.union(...BACKEND_REASONS.map((reason) => v.literal(reason)));
const rowOf = (ctx: QueryCtx | MutationCtx) => ctx.db.query("modelBackends").first();

/** `due`: it was left alone long enough, or the key is a new one. */
export const look = internalQuery({
  args: { key: v.string() },
  handler: async (ctx, { key }): Promise<{ open: boolean; due: boolean }> => {
    const row = await rowOf(ctx);
    if (!row || row.open) return { open: true, due: false };
    const now = Date.now();
    return { open: false, due: row.key !== key || ((row.until ?? 0) <= now && (row.tryingUntil ?? 0) <= now) };
  },
});

export const tryAgain = internalMutation({
  args: { key: v.string() },
  handler: async (ctx, { key }): Promise<ModelBackendAnswer> => {
    const row = await rowOf(ctx);
    if (!row || row.open) return { open: true };
    const now = Date.now();
    if (row.key === key && ((row.until ?? 0) > now || (row.tryingUntil ?? 0) > now)) return { open: false };
    await ctx.db.patch(row._id, { ...(row.key === key ? {} : { key, failures: 0, until: now }), tryingUntil: now + TRYING_MS, updatedAt: now });
    return { open: true, trying: true };
  },
});

export const failed = internalMutation({
  args: { key: v.string(), reason: vReason, status: v.optional(v.number()), retryAfterMs: v.optional(v.number()) },
  handler: async (ctx, args): Promise<null> => {
    const now = Date.now();
    const row = await rowOf(ctx);
    const same = row?.key === args.key ? row : null;
    if (args.reason === "request" && (!same || same.open)) {
      const before = same?.refusals && now - same.refusals.from < REFUSALS.withinMs ? same.refusals : { from: now, count: 0 };
      const refusals = { from: before.from, count: before.count + 1 };
      if (refusals.count < REFUSALS.count) {
        const next = { key: args.key, open: true, failures: 0, refusals, updatedAt: now };
        if (row) await ctx.db.replace(row._id, next);
        else await ctx.db.insert("modelBackends", next);
        return null;
      }
    }
    // Several workers find out at the same moment: that is one failure.
    if (same && !same.open && (same.until ?? 0) > now && (same.tryingUntil ?? 0) <= now && same.reason === args.reason) return null;
    const failures = (same && !same.open ? same.failures : 0) + 1;
    const next = {
      key: args.key,
      open: false,
      reason: args.reason,
      ...(args.status ? { status: args.status } : {}),
      failures,
      since: same && !same.open ? (same.since ?? now) : now,
      until: now + backendWait(args.reason, failures, args.retryAfterMs),
      updatedAt: now,
    };
    if (row) await ctx.db.replace(row._id, next);
    else await ctx.db.insert("modelBackends", next);
    return null;
  },
});

export const answered = internalMutation({
  args: { key: v.string() },
  handler: async (ctx, { key }): Promise<null> => {
    const row = await rowOf(ctx);
    if (row && !row.open) await ctx.db.replace(row._id, { key, open: true, failures: 0, updatedAt: Date.now() });
    return null;
  },
});

/** For the platform's operators. Null when nothing was ever wrong. */
export const status = query({
  args: {},
  handler: async (ctx): Promise<{ open: boolean; reason?: BackendReason; status?: number; since?: number; until?: number } | null> => {
    const actor = await resolveActorContext(ctx).catch(() => null);
    if (!actor?.platformOperator) return null;
    const row = await rowOf(ctx);
    if (!row) return null;
    return {
      open: row.open,
      ...(row.reason ? { reason: row.reason as BackendReason } : {}),
      ...(row.status ? { status: row.status } : {}),
      ...(row.since ? { since: row.since } : {}),
      ...(row.until ? { until: row.until } : {}),
    };
  },
});

/** The credit is topped up: the next answer tries it, not the one in an hour. */
export const tryNow = mutation({
  args: {},
  handler: async (ctx): Promise<null> => {
    const actor = await resolveActorContext(ctx);
    if (!actor.platformOperator) throw new Error("AUTH_OPERATOR_REQUIRED: Platform operator access is required.");
    const row = await rowOf(ctx);
    if (!row || row.open) return null;
    const now = Date.now();
    await ctx.db.patch(row._id, { until: now, tryingUntil: undefined, failures: 0, updatedAt: now });
    await writeAuditEvent(ctx, { actorAccountId: actor.accountId, action: "platform.model.tried", targetType: "platform", targetId: "ai", retentionClass: "security" });
    return null;
  },
});
