import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { query } from "./functions";
// Saving a connection may wake parked links, which runs the artifact triggers.
import { internalMutation } from "./orgNodeMutation";
import { getAuthenticatedAccount } from "./identityShared";
import { saveArgs, saveConnectionFor } from "./cloudConnections";

/*
 * A provider sign-in started from Spectra. The connect route records the hash
 * of the code its signed state carries; the callback finishes it once. The
 * record, not the browser, says which account the grant belongs to: the
 * desktop app opens Microsoft and Google in the person's own browser, which
 * has neither the app's cookie nor its session, and the sign-in still has to
 * reach the account that started it. The page that started it watches the
 * outcome under a random word of its own.
 */

export const SIGN_IN_TTL_MS = 10 * 60_000;
/** Sign-ins one account may have open at once. */
const OPEN_PER_ACCOUNT = 8;
const OUTCOMES = new Set(["connected", "cancelled", "failed", "scope", "school", "expired"]);

async function dropEnded(ctx: MutationCtx, accountId: Id<"accounts">, at: number) {
  const ended = await ctx.db.query("connectorSignIns")
    .withIndex("by_account_expires", (q) => q.eq("accountId", accountId).lt("expiresAt", at))
    .take(20);
  for (const row of ended) await ctx.db.delete(row._id);
}

export const start = internalMutation({
  args: { accountId: v.id("accounts"), provider: v.string(), codeHash: v.string(), watch: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const at = Date.now();
    await dropEnded(ctx, args.accountId, at);
    const open = await ctx.db.query("connectorSignIns")
      .withIndex("by_account_expires", (q) => q.eq("accountId", args.accountId).gte("expiresAt", at))
      .take(OPEN_PER_ACCOUNT);
    // Past this, the oldest open one gives way: a person pressing Connect again isn't an attack.
    if (open.length >= OPEN_PER_ACCOUNT) await ctx.db.delete(open[0]!._id);
    await ctx.db.insert("connectorSignIns", {
      accountId: args.accountId,
      provider: args.provider.slice(0, 20),
      codeHash: args.codeHash.slice(0, 100),
      ...(args.watch ? { watch: args.watch.slice(0, 64) } : {}),
      expiresAt: at + SIGN_IN_TTL_MS,
    });
    return null;
  },
});

/** The sign-in's record if it can still be finished by this account and provider. */
async function openRecord(ctx: MutationCtx, codeHash: string, accountId: Id<"accounts">, provider: string) {
  const row = await ctx.db.query("connectorSignIns").withIndex("by_code", (q) => q.eq("codeHash", codeHash)).unique();
  if (!row) return { row: null, usable: false };
  const usable = row.accountId === accountId && row.provider === provider && !row.usedAt && row.expiresAt >= Date.now();
  return { row, usable };
}

/**
 * Keeps the grant for the account that started the sign-in. Without a record
 * (a sign-in begun before records existed) only the browser that began it,
 * still signed in as that account, may finish it.
 */
export const finish = internalMutation({
  args: { codeHash: v.string(), accountId: v.id("accounts"), provider: v.string(), sameBrowser: v.boolean(), connection: v.object(saveArgs) },
  handler: async (ctx, args) => {
    if (args.connection.provider !== args.provider) throw new Error("SIGN_IN_EXPIRED");
    const { row, usable } = await openRecord(ctx, args.codeHash, args.accountId, args.provider);
    if (row ? !usable : !args.sameBrowser) throw new Error("SIGN_IN_EXPIRED");
    const connectionId = await saveConnectionFor(ctx, args.accountId, args.connection);
    if (row) await ctx.db.patch(row._id, { usedAt: Date.now(), outcome: "connected", connectionId });
    return connectionId;
  },
});

/** A sign-in that ended without a grant: said to the page watching it. */
export const fail = internalMutation({
  args: { codeHash: v.string(), accountId: v.id("accounts"), provider: v.string(), outcome: v.string() },
  handler: async (ctx, args) => {
    const { row, usable } = await openRecord(ctx, args.codeHash, args.accountId, args.provider);
    if (!row || !usable) return null;
    await ctx.db.patch(row._id, { usedAt: Date.now(), outcome: OUTCOMES.has(args.outcome) ? args.outcome : "failed" });
    return null;
  },
});

/** How the sign-in a page started under `watch` ended, once it has. */
export const outcome = query({
  args: { watch: v.string() },
  handler: async (ctx, args) => {
    const account = await getAuthenticatedAccount(ctx);
    if (!account || !args.watch) return null;
    const row = await ctx.db.query("connectorSignIns").withIndex("by_watch", (q) => q.eq("watch", args.watch)).first();
    if (!row || row.accountId !== account._id || !row.outcome) return null;
    return { provider: row.provider, outcome: row.outcome, connectionId: row.connectionId ?? null };
  },
});
