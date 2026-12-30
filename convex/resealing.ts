import { v } from "convex/values";
import { internalMutation, internalQuery } from "./functions";
import { vSealed } from "./codeSchema";

/*
 * Replacing the master key (docs/RUNBOOK.md, "Replacing keys"):
 * scripts/ops/reseal.ts reads every locked value a page at a time, opens and
 * locks it again on the operator's computer, and puts it back. Convex never
 * sees a key or what is inside, here as anywhere. A sign-in at GitHub on its
 * way (githubSignIns) and the AI's talks (spectraTalks) aren't here: they open
 * with either key, end by themselves, and are begun anew when they don't open.
 */

const vTable = v.union(v.literal("cloudConnections"), v.literal("githubAccounts"), v.literal("secretRecords"));
const PAGE = 100;

/** One page of a table's locked values and whom each belongs to. */
export const page = internalQuery({
  args: { table: vTable, cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { table, cursor }) => {
    const options = { cursor, numItems: PAGE };
    if (table === "secretRecords") {
      const got = await ctx.db.query("secretRecords").paginate(options);
      return {
        cursor: got.isDone ? null : got.continueCursor,
        rows: got.page.map(({ _id, ciphertext, nonce, authTag, keyVersion, schoolId, purpose }) => ({
          id: String(_id), sealed: { ciphertext, nonce, authTag, keyVersion }, owner: String(schoolId ?? ""), about: purpose,
        })),
      };
    }
    const got = table === "cloudConnections" ? await ctx.db.query("cloudConnections").paginate(options) : await ctx.db.query("githubAccounts").paginate(options);
    return {
      cursor: got.isDone ? null : got.continueCursor,
      rows: got.page.map((row) => ({ id: String(row._id), sealed: row.token, owner: String(row.accountId), about: "provider" in row ? String(row.provider) : "github" })),
    };
  },
});

/** Puts values back under the new lock. One that changed since it was read (a renewed token) is left for the next round. */
export const put = internalMutation({
  args: { table: vTable, rows: v.array(v.object({ id: v.string(), was: v.string(), sealed: vSealed })) },
  handler: async (ctx, { table, rows }) => {
    let put = 0;
    for (const { id, was, sealed } of rows.slice(0, PAGE)) {
      if (table === "secretRecords") {
        const known = ctx.db.normalizeId("secretRecords", id);
        const row = known && (await ctx.db.get(known));
        if (row?.ciphertext !== was) continue;
        await ctx.db.patch(row._id, sealed);
      } else {
        const known = ctx.db.normalizeId(table, id);
        const row = known && (await ctx.db.get(known));
        if (row?.token.ciphertext !== was) continue;
        await ctx.db.patch(row._id, { token: sealed });
      }
      put += 1;
    }
    return put;
  },
});
