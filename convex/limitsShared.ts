import type { Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { getActiveMembership } from "./identityShared";
import { ENDED_KEEP_MS, LIMITS, NO_END, winningOverride, type LimitId, type LimitSource } from "../shared/limits";

/*
 * The limit checks every writer calls (docs/workspace/09-admin.md, "Limits").
 * Kept apart from limits.ts, which registers functions, so metering and the
 * AI gate can import them without a cycle.
 */

export type Ctx = QueryCtx | MutationCtx;

/** Most overrides one check reads per scope; there are a handful at most. */
const PER_SCOPE = 10;

export type EffectiveLimit = { value: number; source: LimitSource; overrideId?: Id<"limitOverrides">; endsAt?: number };

async function runningOverrides(ctx: Ctx, limit: LimitId, accountId: Id<"accounts"> | undefined, schoolId: Id<"schools"> | undefined, now: number) {
  const [person, school, everyone] = await Promise.all([
    accountId
      ? ctx.db.query("limitOverrides").withIndex("by_person", (q) => q.eq("accountId", accountId).eq("limit", limit).gt("endsAt", now)).take(PER_SCOPE)
      : [],
    schoolId
      ? ctx.db
          .query("limitOverrides")
          .withIndex("by_school", (q) => q.eq("schoolId", schoolId).eq("scope", "school").eq("limit", limit).gt("endsAt", now))
          .take(PER_SCOPE)
      : [],
    ctx.db.query("limitOverrides").withIndex("by_scope", (q) => q.eq("scope", "everyone").eq("limit", limit).gt("endsAt", now)).take(PER_SCOPE),
  ]);
  return [...person, ...school, ...everyone];
}

/** A person's limit now, and where it came from. */
export async function effectiveLimit(
  ctx: Ctx,
  input: { accountId?: Id<"accounts">; schoolId?: Id<"schools"> | null },
  limit: LimitId,
  now: number,
): Promise<EffectiveLimit> {
  let schoolId = input.schoolId ?? undefined;
  if (input.schoolId === undefined && input.accountId) schoolId = (await getActiveMembership(ctx, input.accountId))?.schoolId;
  const best = winningOverride(await runningOverrides(ctx, limit, input.accountId, schoolId, now), now);
  if (!best) return { value: LIMITS[limit].defaultValue, source: "default" };
  return { value: best.value, source: best.scope, overrideId: best._id, endsAt: best.endsAt === NO_END ? undefined : best.endsAt };
}

// ------------------------------------------------------------------ storage

export const STORAGE_FULL_MESSAGE =
  "STORAGE_LIMIT_REACHED: Your Spectra storage is full. Nothing was removed; free some space, or ask your school for more.";

export async function personStorageRow(ctx: Ctx, accountId: Id<"accounts">) {
  return ctx.db.query("personStorage").withIndex("by_account", (q) => q.eq("accountId", accountId)).unique();
}

/** Moves a person's stored bytes; called once per ledgered storage event. */
export async function addPersonStorageBytes(ctx: MutationCtx, accountId: Id<"accounts">, bytes: number, now: number) {
  const row = await personStorageRow(ctx, accountId);
  if (row) await ctx.db.patch(row._id, { bytes: Math.max(0, row.bytes + bytes), updatedAt: now });
  else if (bytes > 0) await ctx.db.insert("personStorage", { accountId, bytes, updatedAt: now });
}

/**
 * New bytes stop at the person's storage limit (06): an upload or a file from
 * a computer is refused, and nothing already kept is touched.
 */
export async function assertStorageRoom(ctx: MutationCtx, accountId: Id<"accounts"> | undefined, incomingBytes: number, schoolId?: Id<"schools">) {
  if (!accountId || incomingBytes <= 0) return;
  const used = (await personStorageRow(ctx, accountId))?.bytes ?? 0;
  const { value } = await effectiveLimit(ctx, { accountId, schoolId }, "storage", Date.now());
  if (used + incomingBytes > value) throw new Error(STORAGE_FULL_MESSAGE);
}

// ------------------------------------------------------------- the sweeper

/** Ended overrides leave the Limits tab's "Ended" list after 30 days. */
export async function sweepLimitOverrides(ctx: MutationCtx, now: number, batch: number) {
  const old = await ctx.db.query("limitOverrides").withIndex("by_ends", (q) => q.lt("endsAt", now - ENDED_KEEP_MS)).take(batch);
  for (const row of old) await ctx.db.delete(row._id);
  return { removed: { limitOverrides: old.length }, more: old.length === batch };
}
