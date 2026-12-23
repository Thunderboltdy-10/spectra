import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { WORKSPACE_MOTIFS, isWorkspaceMotif, motifOfName, type WorkspaceMotifKey } from "../shared/workspace-motifs";
import { embeddingVersion, requestEmbeddings } from "./embeddingProvider";
import { action, internalAction, internalMutation, internalQuery } from "./functions";

/*
 * The engraving on a workspace's cover, for a name whose words don't say one:
 * the server compares what the name means with what each engraving is for.
 * Asked once per name and kept, so a cover never waits for it or changes by
 * itself later. No model is asked anything; this is the search's own index.
 */

/**
 * How close a name has to be to what an engraving is for. A name that could be
 * several things ("Stuff", "Notes") sits near many at once, so standing clear
 * of the next one counts as much as being near. Set against real names.
 */
const CLOSE = 0.32;
const CLOSE_AND_CLEAR = 0.42;

const MEANT = WORKSPACE_MOTIFS.flatMap((motif) => ("says" in motif ? [{ key: motif.key as WorkspaceMotifKey, says: motif.says }] : []));
let known: { version: string; vectors: number[][] } | null = null;

const cosine = (a: number[], b: number[]) => {
  let [dot, aa, bb] = [0, 0, 0];
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i]! * b[i]!;
    aa += a[i]! * a[i]!;
    bb += b[i]! * b[i]!;
  }
  return dot / (Math.sqrt(aa * bb) || 1);
};

/** The engraving nearest in meaning, `null` when none is near, `undefined` when it couldn't be asked. */
async function meantBy(name: string): Promise<WorkspaceMotifKey | null | undefined> {
  const version = embeddingVersion();
  const text = name.trim().slice(0, 200);
  if (!version || !text) return undefined;
  if (known?.version !== version) {
    const vectors: number[][] = [];
    for (let start = 0; start < MEANT.length; start += 32) {
      const batch = await requestEmbeddings(MEANT.slice(start, start + 32).map((motif) => motif.says), { timeoutMs: 6_000 });
      if (!batch.ok) return undefined;
      vectors.push(...batch.vectors);
    }
    known = { version, vectors };
  }
  const asked = await requestEmbeddings([text], { timeoutMs: 6_000 });
  if (!asked.ok) return undefined;
  const scored = known.vectors.map((vector, index) => ({ key: MEANT[index]!.key, score: cosine(asked.vectors[0]!, vector) })).sort((a, b) => b.score - a.score);
  const [first, next] = [scored[0]!, scored[1]!];
  return first.score >= CLOSE && first.score * 2 - next.score >= CLOSE_AND_CLEAR ? first.key : null;
}

/** For the cover drawn while someone types a new workspace's name. */
export const forName = action({
  args: { name: v.string() },
  handler: async (ctx, { name }): Promise<WorkspaceMotifKey | null> => {
    if (!(await ctx.auth.getUserIdentity())) throw new Error("AUTH_NO_SCHOOL: An active school membership is required.");
    const said = motifOfName(name);
    if (said) return said;
    await ctx.runMutation(internal.semantic.admitSearch, {});
    return (await meantBy(name)) ?? null;
  },
});

/** The engraving a cover shows, when it isn't what its name's words say or its own rosette. */
export function motifShown(workspace: Pick<Doc<"spectraWorkspaces">, "title" | "motif" | "motifGuess">) {
  if (isWorkspaceMotif(workspace.motif)) return workspace.motif;
  if (motifOfName(workspace.title)) return undefined;
  return workspace.motifGuess?.name === workspace.title ? workspace.motifGuess.motif : undefined;
}

const unread = (workspace: Doc<"spectraWorkspaces">) => !workspace.motif && workspace.motifGuess?.name !== workspace.title && !motifOfName(workspace.title);

/** After a workspace is made or renamed: asks what its name means, if its words don't say. */
export async function readMotifSoon(ctx: MutationCtx, workspaceId: Id<"spectraWorkspaces">) {
  const workspace = await ctx.db.get(workspaceId);
  if (workspace && unread(workspace)) await ctx.scheduler.runAfter(0, internal.workspaceMotifs.read, { workspaceIds: [workspaceId] });
}

export const names = internalQuery({
  args: { workspaceIds: v.array(v.id("spectraWorkspaces")) },
  handler: async (ctx, { workspaceIds }) =>
    (await Promise.all(workspaceIds.map((id) => ctx.db.get(id)))).flatMap((workspace) => (workspace && unread(workspace) ? [{ workspaceId: workspace._id, name: workspace.title }] : [])),
});

export const keep = internalMutation({
  args: { workspaceId: v.id("spectraWorkspaces"), name: v.string(), motif: v.optional(v.string()) },
  handler: async (ctx, { workspaceId, name, motif }) => {
    const workspace = await ctx.db.get(workspaceId);
    // Renamed while it was asked about: the new name has its own turn.
    if (workspace?.title === name) await ctx.db.patch(workspaceId, { motifGuess: { name, ...(motif ? { motif } : {}) } });
    return null;
  },
});

/** One that couldn't be asked is left for the next daily look (`proposals.look`); nothing here tries again by itself. */
export const read = internalAction({
  args: { workspaceIds: v.array(v.id("spectraWorkspaces")) },
  handler: async (ctx, args): Promise<null> => {
    const asked: Array<{ workspaceId: Id<"spectraWorkspaces">; name: string }> = await ctx.runQuery(internal.workspaceMotifs.names, args);
    for (const { workspaceId, name } of asked) {
      const motif = await meantBy(name);
      if (motif === undefined) return null;
      await ctx.runMutation(internal.workspaceMotifs.keep, { workspaceId, name, ...(motif ? { motif } : {}) });
    }
    return null;
  },
});
