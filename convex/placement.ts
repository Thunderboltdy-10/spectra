import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { ActionCtx, QueryCtx } from "./_generated/server";
import { embeddingVersion, requestEmbeddings } from "./embeddingProvider";
import { action, internalQuery } from "./functions";
import { getAuthenticatedActor } from "./identityShared";
import { findPrimaryNode, isGeneralWorkspace } from "./orgTreeShared";
import { vectorHits } from "./semantic";
import { NEAR, shelfByCompany, shelfByWords, type Neighbour, type Shelf } from "../shared/placement";

/*
 * Where each of a few new things belongs in a person's Library
 * (shared/placement.ts has the rules). Asked by the Add sheet the moment
 * something is ticked, so it has to answer in well under a second: words
 * first, then one lookup in the index the search already keeps. No model.
 */

const ITEMS_MAX = 40;
/** Things whose words say nothing that are looked up by meaning at once. */
const MEANT_MAX = 12;
const SHELVES_MAX = 200;

const vItem = v.object({ name: v.string(), path: v.optional(v.string()) });
export type Guess = { nodeId: string; name: string; /** What it goes with there; absent when its own name says the place. */ like?: string } | null;

/** The places something could go: workspaces, folders at the top, and the folders right inside a workspace. */
async function shelvesOf(ctx: QueryCtx, accountId: Id<"accounts">): Promise<Shelf[]> {
  const inside = async (parentId: Id<"orgNodes"> | null) =>
    (await ctx.db.query("orgNodes").withIndex("by_account_parent_order", (q) => q.eq("accountId", accountId).eq("parentId", parentId)).take(300))
      .filter((node) => node.deletedAt === undefined && (node.kind === "workspace" || node.kind === "folder"));
  const top = await inside(null);
  const shelves: Shelf[] = [];
  for (const node of top) {
    if (shelves.length >= SHELVES_MAX) break;
    const workspaceId = node.kind === "workspace" && node.sourceId ? ctx.db.normalizeId("spectraWorkspaces", node.sourceId) : null;
    const workspace = workspaceId ? await ctx.db.get(workspaceId) : null;
    // General is where things wait to be sorted, never where they are sorted to.
    if (workspace && isGeneralWorkspace(workspace)) continue;
    shelves.push({ nodeId: node._id, name: node.name, workspace: node.kind === "workspace" });
    for (const child of await inside(node._id)) shelves.push({ nodeId: child._id, name: child.name, workspace: child.kind === "workspace" });
  }
  return shelves.slice(0, SHELVES_MAX);
}

export const shelves = internalQuery({
  args: {},
  handler: async (ctx): Promise<Shelf[]> => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) throw new Error("AUTH_NO_SCHOOL: An active school membership is required.");
    return shelvesOf(ctx, actor.accountId);
  },
});

/** Where the items a vector search found sit in this person's own Library; ones that aren't there are left out. */
export const homes = internalQuery({
  args: { hits: v.array(v.array(v.object({ id: v.id("semanticItems"), similarity: v.number() }))), except: v.optional(v.array(v.string())) },
  handler: async (ctx, args): Promise<Neighbour[][]> => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) return args.hits.map(() => []);
    const except = new Set(args.except ?? []);
    const known = new Map<string, Promise<Omit<Neighbour, "similarity"> | null>>();
    const home = (id: Id<"semanticItems">) => {
      const under = known.get(id) ?? (async () => {
        const row = await ctx.db.get(id);
        if (!row || row.itemKind !== "artifact" || row.ownerAccountId !== actor.accountId || except.has(row.itemId)) return null;
        const node = await findPrimaryNode(ctx, actor.accountId, "work", row.itemId);
        if (!node || node.deletedAt !== undefined) return null;
        const places: Array<{ nodeId: string; name: string }> = [];
        let at: Doc<"orgNodes"> | null = node.parentId ? await ctx.db.get(node.parentId) : null;
        for (let hops = 0; at && hops < 12; hops += 1) {
          if (at.deletedAt !== undefined) return null;
          const workspaceId = at.kind === "workspace" && at.sourceId ? ctx.db.normalizeId("spectraWorkspaces", at.sourceId) : null;
          const workspace = workspaceId ? await ctx.db.get(workspaceId) : null;
          if (!workspace || !isGeneralWorkspace(workspace)) places.push({ nodeId: at._id, name: at.name });
          at = at.parentId ? await ctx.db.get(at.parentId) : null;
        }
        return places.length ? { title: node.name, places } : null;
      })();
      known.set(id, under);
      return under;
    };
    return Promise.all(args.hits.map(async (hits) =>
      (await Promise.all(hits.map(async (hit) => ({ hit, at: await home(hit.id) })))).flatMap(({ hit, at }) => (at ? [{ ...at, similarity: hit.similarity }] : []))));
  },
});

/** Each thing's place, `null` where nothing says it. `centroid`: what one already here is about, instead of asking for its name's meaning. */
export async function guessPlaces(ctx: ActionCtx, items: ReadonlyArray<{ name: string; path?: string; centroid?: number[] }>, except: string[] = []): Promise<Guess[]> {
  const places: Shelf[] = await ctx.runQuery(internal.placement.shelves, {});
  if (!places.length) return items.map(() => null);
  const guesses = items.map((item): Guess => {
    const shelf = shelfByWords(item, places);
    return shelf ? { nodeId: shelf.nodeId, name: shelf.name } : null;
  });
  const open = items.flatMap((item, index) => (guesses[index] ? [] : [{ item, index }])).slice(0, MEANT_MAX);
  if (!open.length) return guesses;
  const asking = open.filter(({ item }) => !item.centroid);
  const said = asking.length
    ? await requestEmbeddings(asking.map(({ item }) => [item.name.replace(/\.[a-z0-9]{2,5}$/i, ""), item.path].filter(Boolean).join(" · ").slice(0, 300) || "untitled"), { timeoutMs: 4_000, attempts: 1 })
    : null;
  // Meaning can't be asked now: what the words said stands, and the rest is the person's.
  if (said && !said.ok) return guesses;
  const prepared: { keys: string[] } = await ctx.runQuery(internal.semantic.prepare, { kinds: ["artifact"] });
  const version = said?.version ?? embeddingVersion();
  if (!prepared.keys.length || !version) return guesses;
  const vectors = open.map(({ item }) => item.centroid ?? said!.vectors[asking.findIndex((entry) => entry.item === item)]!);
  const hits = await Promise.all(vectors.map((vector) => vectorHits(ctx, "semanticItems", vector, version, prepared.keys, 24)));
  const company: Neighbour[][] = await ctx.runQuery(internal.placement.homes, {
    hits: hits.map((list) => list.filter((hit) => hit.similarity >= NEAR).slice(0, 16).map((hit) => ({ id: hit.id as Id<"semanticItems">, similarity: hit.similarity }))), except,
  });
  open.forEach(({ index }, position) => {
    guesses[index] = shelfByCompany(company[position] ?? []);
  });
  return guesses;
}

export const guess = action({
  args: { items: v.array(vItem) },
  handler: async (ctx, args): Promise<Guess[]> => {
    if (!(await ctx.auth.getUserIdentity())) throw new Error("AUTH_NO_SCHOOL: An active school membership is required.");
    await ctx.runMutation(internal.semantic.admitSearch, {});
    return guessPlaces(ctx, args.items.slice(0, ITEMS_MAX).map((item) => ({ name: item.name.slice(0, 200), ...(item.path ? { path: item.path.slice(0, 400) } : {}) })));
  },
});
