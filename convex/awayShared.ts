import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { AWAY_AFTER_MS } from "../shared/away";

/*
 * Whether a person is around (shared/away.ts). `lastSeenAt` moves at most
 * twice a day, so someone is never called away before two and a half days.
 */

type Seen = Pick<Doc<"accounts">, "lastSeenAt" | "updatedAt">;

export const isAway = (account: Seen, now: number) => now - (account.lastSeenAt ?? account.updatedAt) > AWAY_AFTER_MS;

export async function accountAway(ctx: Pick<QueryCtx, "db">, accountId: Id<"accounts">, now: number) {
  const account = await ctx.db.get(accountId);
  return !account || isAway(account, now);
}

/** The account row is read by every open page, so it moves rarely. */
const SEEN_EVERY_MS = 12 * 60 * 60_000;

/** The person is here. Says whether they were away until now: their school syncs, which rested, start again. */
export async function noteHere(ctx: Pick<MutationCtx, "db" | "scheduler">, account: Doc<"accounts">, now: number) {
  if (now - (account.lastSeenAt ?? 0) <= SEEN_EVERY_MS) return false;
  await ctx.db.patch(account._id, { lastSeenAt: now });
  return resumeFrom(ctx, account, now);
}

export async function resumeFrom(ctx: Pick<MutationCtx, "scheduler">, account: Doc<"accounts">, now: number) {
  if (now - (account.lastSeenAt ?? 0) <= AWAY_AFTER_MS) return false;
  await ctx.scheduler.runAfter(0, internal.managebac.resumeRestedSyncs, { accountId: account._id });
  return true;
}
