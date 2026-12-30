import { v, type Infer } from "convex/values";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation, mutation, query } from "./functions";
import { codeUnit, projectsOf } from "./codeProjects";
import { vSealed } from "./codeSchema";
import { computerForKey, confirmComputer } from "./githubComputers";
import { shown } from "./signInTickets";
import { artifactSummaryFor } from "./orgTreeShared";
import { requireSpectraActor } from "./spectraShared";

/*
 * A person's GitHub (docs/workspace/12-code.md, "GitHub"). They sign in at
 * GitHub with a code, choose there which repositories Spectra may use, and
 * the server keeps the key sealed. A page learns who they are there, and
 * nothing more: every call to GitHub is made by the server.
 */

const LEASE_MS = 30_000;
const SIGN_INS = 5;

const accountOf = (ctx: QueryCtx | MutationCtx, accountId: Id<"accounts">) =>
  ctx.db.query("githubAccounts").withIndex("by_account", (q) => q.eq("accountId", accountId)).first();

/** Whether Spectra is named beside the person: in general, and for one project when it has its own answer. */
async function attributionOf(ctx: QueryCtx | MutationCtx, accountId: Id<"accounts">, artifactId?: string) {
  const settings = await ctx.db.query("codeSettings").withIndex("by_account", (q) => q.eq("accountId", accountId)).first();
  const id = artifactId ? ctx.db.normalizeId("spectraArtifacts", artifactId) : null;
  const unit = id ? await codeUnit(ctx, accountId, id) : null;
  return { everywhere: settings?.coauthor ?? true, here: unit?.code?.coauthor ?? true };
}

export const mine = query({
  args: {},
  handler: async (ctx) => {
    const { accountId } = await requireSpectraActor(ctx);
    const row = await accountOf(ctx, accountId);
    // One GitHub no longer accepts is one to connect again: it says so on the Connections page.
    return row ? { login: row.login, name: row.name ?? null, ended: row.state === "ended", connectedAt: row.connectedAt } : null;
  },
});

export const attribution = query({
  args: { artifactId: v.optional(v.string()) },
  handler: async (ctx, { artifactId }) => attributionOf(ctx, (await requireSpectraActor(ctx)).accountId, artifactId),
});

export const setAttribution = mutation({
  args: { on: v.boolean() },
  handler: async (ctx, { on }) => {
    const { accountId } = await requireSpectraActor(ctx);
    const row = await ctx.db.query("codeSettings").withIndex("by_account", (q) => q.eq("accountId", accountId)).first();
    if (row) await ctx.db.patch(row._id, { coauthor: on });
    else await ctx.db.insert("codeSettings", { accountId, coauthor: on });
    return null;
  },
});

/** Forgets the key. Files, repositories and commits stay as they are, here and there. */
export const disconnect = mutation({
  args: {},
  handler: async (ctx) => {
    const { accountId } = await requireSpectraActor(ctx);
    for (const row of await ctx.db.query("githubAccounts").withIndex("by_account", (q) => q.eq("accountId", accountId)).collect()) await ctx.db.delete(row._id);
    for (const row of await ctx.db.query("githubSignIns").withIndex("by_account", (q) => q.eq("accountId", accountId)).collect()) await ctx.db.delete(row._id);
    return null;
  },
});

const vAsk = v.union(
  v.object({ do: v.literal("read"), accountId: v.id("accounts") }),
  v.object({ do: v.literal("start"), accountId: v.id("accounts"), device: vSealed, every: v.number(), expiresAt: v.number() }),
  v.object({ do: v.literal("check"), accountId: v.id("accounts"), id: v.string() }),
  v.object({ do: v.literal("slower"), accountId: v.id("accounts"), id: v.string(), every: v.number() }),
  v.object({ do: v.literal("over"), accountId: v.id("accounts"), id: v.string() }),
  v.object({
    do: v.literal("finish"), accountId: v.id("accounts"), id: v.string(), token: vSealed,
    login: v.string(), name: v.optional(v.string()), email: v.string(), userId: v.number(),
  }),
  v.object({ do: v.literal("lease"), accountId: v.id("accounts"), ciphertext: v.string() }),
  v.object({ do: v.literal("token"), accountId: v.id("accounts"), token: v.optional(vSealed), ended: v.optional(v.boolean()) }),
  v.object({ do: v.literal("computer"), accountId: v.id("accounts"), computer: v.optional(v.string()) }),
  v.object({ do: v.literal("confirm"), accountId: v.id("accounts"), computer: v.string(), provedAt: v.number(), sessionAt: v.number() }),
  v.object({ do: v.literal("shown"), clerkId: v.string(), provedAt: v.number(), sessionAt: v.number(), ticketUntil: v.optional(v.number()) }),
  v.object({ do: v.literal("projects"), accountId: v.id("accounts") }),
  v.object({ do: v.literal("attribution"), accountId: v.id("accounts"), artifactId: v.optional(v.string()) }),
);
export type GitHubAsk = Infer<typeof vAsk>;

/** A sign-in of this person that is still good. */
async function signInOf(ctx: MutationCtx, accountId: Id<"accounts">, id: string) {
  const known = ctx.db.normalizeId("githubSignIns", id);
  const row = known ? await ctx.db.get(known) : null;
  return row && row.accountId === accountId && row.expiresAt > Date.now() ? row : null;
}

/** What the server asks (lib/connectors/github), over the signed gateway only. */
export const serve = internalMutation({
  args: { ask: vAsk },
  handler: async (ctx, { ask }): Promise<unknown> => {
    const now = Date.now();
    if (ask.do === "shown") return await shown(ctx, ask.clerkId, ask, ask.ticketUntil, now);
    const { accountId } = ask;
    switch (ask.do) {
      case "read": {
        const row = await accountOf(ctx, accountId);
        return row && { login: row.login, name: row.name ?? null, email: row.email, userId: row.userId, token: row.token, ended: row.state === "ended" };
      }
      case "start": {
        const before = await ctx.db.query("githubSignIns").withIndex("by_account", (q) => q.eq("accountId", accountId)).collect();
        for (const row of before) if (row.expiresAt <= now || before.length >= SIGN_INS) await ctx.db.delete(row._id);
        return await ctx.db.insert("githubSignIns", { accountId, device: ask.device, every: ask.every, nextAt: now + ask.every * 1000, expiresAt: ask.expiresAt });
      }
      case "check": {
        const row = await signInOf(ctx, accountId, ask.id);
        if (!row) return null;
        // Two pages with the same code never ask GitHub faster than it wants.
        if (row.nextAt > now + 500) return { wait: Math.ceil((row.nextAt - now) / 1000) };
        await ctx.db.patch(row._id, { nextAt: now + row.every * 1000 });
        return { device: row.device, every: row.every };
      }
      case "slower": {
        const row = await signInOf(ctx, accountId, ask.id);
        if (row) await ctx.db.patch(row._id, { every: ask.every, nextAt: now + ask.every * 1000 });
        return null;
      }
      case "over": {
        const row = await signInOf(ctx, accountId, ask.id);
        if (row) await ctx.db.delete(row._id);
        return null;
      }
      case "finish": {
        const { do: _do, id, ...account } = ask;
        const row = await signInOf(ctx, accountId, id);
        if (!row) return false;
        await ctx.db.delete(row._id);
        const known = await accountOf(ctx, accountId);
        const next = { ...account, state: "active" as const, connectedAt: now };
        if (known) await ctx.db.replace(known._id, next);
        else await ctx.db.insert("githubAccounts", next);
        return true;
      }
      case "lease": {
        const row = await accountOf(ctx, accountId);
        if (!row || row.state !== "active") return { status: "ended" };
        if (row.token.ciphertext !== ask.ciphertext) return { status: "changed", token: row.token };
        if ((row.refreshingUntil ?? 0) > now) return { status: "busy" };
        await ctx.db.patch(row._id, { refreshingUntil: now + LEASE_MS });
        return { status: "granted" };
      }
      case "token": {
        const row = await accountOf(ctx, accountId);
        if (row) await ctx.db.patch(row._id, { ...(ask.token ? { token: ask.token } : {}), ...(ask.ended ? { state: "ended" as const } : {}), refreshingUntil: undefined });
        return null;
      }
      case "computer":
        return await computerForKey(ctx, accountId, ask.computer, now);
      case "confirm":
        return await confirmComputer(ctx, accountId, ask.computer, ask, now);
      case "projects": {
        const units = (await projectsOf(ctx, accountId)).filter((unit) => !unit.removedAt && unit.code?.repository);
        const rows = await Promise.all(units.map(async (unit) => {
          const summary = await artifactSummaryFor(ctx, unit.code!.artifactId);
          return summary?.status === "active" ? { artifactId: String(unit.code!.artifactId), title: unit.title, repository: unit.code!.repository! } : null;
        }));
        return rows.filter((row) => row !== null);
      }
      case "attribution":
        return await attributionOf(ctx, accountId, ask.artifactId);
    }
  },
});
