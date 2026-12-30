import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { mutation, query } from "./functions";
import { bytesReadUrl, keepsBytes } from "./blobStore";
import { vJobKind, vJobRead, vRanPicture } from "./deviceJobsSchema";
import { getAuthenticatedActor } from "./identityShared";
import { requireSpectraActor } from "./spectraShared";
import { keptRan, RAN_KEPT_MS, type Ran, type RanRow } from "../shared/ran";

/*
 * What Spectra ran by itself, newest first, for the list in Settings: Python,
 * drawing, exports, commands on the computer, background work.
 */

const LIST = 30;
const SWEEP = 200;

const vRan = v.object({
  key: v.string(),
  kind: v.union(vJobKind, v.literal("command"), v.literal("background"), v.literal("look")),
  title: v.string(),
  ok: v.boolean(),
  where: v.optional(v.string()),
  code: v.optional(v.string()),
  language: v.optional(v.string()),
  read: v.optional(v.array(vJobRead)),
  out: v.optional(v.string()),
  error: v.optional(v.string()),
  pictures: v.optional(v.array(vRanPicture)),
  ms: v.optional(v.number()),
  threadId: v.optional(v.string()),
});

/** One thing that ran. The same key again replaces what was kept of it. */
export async function noteRan(ctx: Pick<MutationCtx, "db">, accountId: Id<"accounts">, { key, threadId, ...ran }: Ran & { key: string; threadId?: string }) {
  const { pictures, ...kept } = keptRan(ran);
  const row = { ...kept, ...(pictures?.length ? { pictures: pictures as Doc<"ran">["pictures"] } : {}), accountId, key: key.slice(0, 200), ...(threadId ? { threadId } : {}), at: Date.now() };
  const before = await ctx.db.query("ran").withIndex("by_account_key", (q) => q.eq("accountId", accountId).eq("key", row.key)).first();
  if (before) await ctx.db.replace(before._id, row);
  else await ctx.db.insert("ran", row);
}

export const note = mutation({
  args: { ran: v.array(vRan) },
  handler: async (ctx, args) => {
    const { accountId } = await requireSpectraActor(ctx);
    for (const each of args.ran.slice(0, 20)) await noteRan(ctx, accountId, each);
    return null;
  },
});

/** Before a time, for the older ones. */
export const latest = query({
  args: { before: v.optional(v.number()) },
  handler: async (ctx, args): Promise<{ rows: RanRow[]; more: boolean }> => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) return { rows: [], more: false };
    const rows = await ctx.db.query("ran").withIndex("by_account_at", (q) => {
      const own = q.eq("accountId", actor.accountId);
      return args.before === undefined ? own : own.lt("at", args.before);
    }).order("desc").take(LIST + 1);
    return {
      rows: rows.slice(0, LIST).map(({ _id, _creationTime, accountId: _account, key: _key, ...row }) => ({ ...row, id: _id })),
      more: rows.length > LIST,
    };
  },
});

/** One of them by its key: a step in a thread opens it. Only its own person sees it. */
export const one = query({
  args: { key: v.string() },
  handler: async (ctx, args): Promise<RanRow | null> => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) return null;
    const row = await ctx.db.query("ran").withIndex("by_account_key", (q) => q.eq("accountId", actor.accountId).eq("key", args.key.slice(0, 200))).first();
    if (!row) return null;
    const { _id, _creationTime, accountId: _account, key: _key, ...rest } = row;
    return { ...rest, id: _id };
  },
});

/** The pictures of one of them, read only when it is opened. They go with the run's files, before the row does. */
export const pictures = query({
  args: { id: v.id("ran") },
  handler: async (ctx, args): Promise<Array<{ title: string; url: string }>> => {
    const actor = await getAuthenticatedActor(ctx);
    const row = actor && await ctx.db.get(args.id);
    if (!row || row.accountId !== actor.accountId) return [];
    const found = await Promise.all((row.pictures ?? []).map(async ({ title, id }) => {
      const file = await ctx.db.get(id);
      const url = file && file.ownerAccountId === actor.accountId && file.status === "active" && keepsBytes(file) ? await bytesReadUrl(ctx, file) : null;
      return url ? [{ title, url }] : [];
    }));
    return found.flat();
  },
});

export async function sweepRan(ctx: MutationCtx, now: number) {
  const rows = await ctx.db.query("ran").withIndex("by_at", (q) => q.lt("at", now - RAN_KEPT_MS)).take(SWEEP);
  for (const row of rows) await ctx.db.delete(row._id);
  return { removed: rows.length, more: rows.length === SWEEP };
}
