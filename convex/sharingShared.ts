import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { evaluateAccessForActor, listDirectlyGrantedResourceIds } from "./authorityShared";
import type { AuthenticatedActor } from "./identityShared";
import { retainSnapshotObject } from "./artifactSnapshots";
import { linkOf } from "./workspaceLinksShared";
import { isSavedVisual } from "../shared/saved-visual";

/*
 * What sending copies and assignments share (11-sharing.md): who is in a
 * workspace, who leads it, where a copy made for someone lands, and the
 * frozen snapshot of an artifact.
 */

type Ctx = QueryCtx | MutationCtx;

/** A class is a few dozen people; past this a roster is read no further. */
export const ROSTER_LIMIT = 200;
/** How many workspaces shared with a person are read for their Shared with me. */
export const PLACES_LIMIT = 60;

/** Leaders of a workspace: its owner. (Naming more leaders comes with groups the school admin makes, 09.) */
export function isLeader(workspace: Pick<Doc<"spectraWorkspaces">, "ownerAccountId">, accountId: Id<"accounts">) {
  return workspace.ownerAccountId === accountId;
}

/** The people a workspace is shared with directly: its members, the owner not counted. */
export async function workspaceMembers(ctx: Ctx, workspace: Doc<"spectraWorkspaces">, limit = ROSTER_LIMIT) {
  const now = Date.now();
  const grants = await ctx.db
    .query("accessGrants")
    .withIndex("by_resource", (q) => q.eq("resourceType", "workspace").eq("resourceId", workspace._id))
    .take(limit * 2);
  const people = new Set<Id<"accounts">>();
  for (const grant of grants) {
    if (grant.principalType !== "account" || grant.source !== "direct" || grant.revokedAt !== undefined) continue;
    if (grant.expiresAt !== undefined && grant.expiresAt <= now) continue;
    const accountId = grant.principalId ? ctx.db.normalizeId("accounts", grant.principalId) : null;
    if (!accountId || accountId === workspace.ownerAccountId) continue;
    people.add(accountId);
    if (people.size >= limit) break;
  }
  return [...people];
}

/** Workspaces shared with the person (where they are a member), live ones only. */
export async function memberWorkspaces(ctx: Ctx, actor: AuthenticatedActor) {
  const ids = await listDirectlyGrantedResourceIds(ctx, actor, "workspace");
  const out: Doc<"spectraWorkspaces">[] = [];
  for (const raw of ids.slice(0, PLACES_LIMIT)) {
    const id = ctx.db.normalizeId("spectraWorkspaces", raw);
    const workspace = id ? await ctx.db.get(id) : null;
    if (workspace && workspace.status === "active" && workspace.schoolId === actor.schoolId) out.push(workspace);
  }
  return out;
}

/** Whether the person can see what is sent to or assigned in a workspace: its owner or one of its members. */
export async function inWorkspace(ctx: Ctx, actor: AuthenticatedActor, workspace: Doc<"spectraWorkspaces">) {
  if (workspace.status !== "active") return false;
  if (workspace.ownerAccountId === actor.accountId) return true;
  const access = await evaluateAccessForActor(ctx, actor, "workspace", workspace._id).catch(() => null);
  return Boolean(access?.allowed);
}

/**
 * The workspaces whose sends and assignments show on a class's page: the
 * class itself, and when it is the person's own class, the workspaces shown
 * inside it (a teacher's Physics inside the student's Physics).
 */
export async function placeSources(ctx: Ctx, actor: AuthenticatedActor, workspaceId: Id<"spectraWorkspaces">) {
  const workspace = await ctx.db.get(workspaceId);
  if (!workspace) return [];
  const sources: Doc<"spectraWorkspaces">[] = [];
  if (await inWorkspace(ctx, actor, workspace)) sources.push(workspace);
  if (workspace.ownerAccountId === actor.accountId) {
    const links = await ctx.db
      .query("workspaceLinks")
      .withIndex("by_account_workspace", (q) => q.eq("accountId", actor.accountId).eq("workspaceId", workspace._id))
      .take(20);
    for (const link of links) {
      const linked = await ctx.db.get(link.linkedWorkspaceId);
      if (linked && (await inWorkspace(ctx, actor, linked))) sources.push(linked);
    }
  }
  return sources;
}

/** Where a copy made for the person from a workspace lands: their own class it shows inside, else General. */
export async function copyHome(ctx: Ctx, actor: AuthenticatedActor, workspaceId: Id<"spectraWorkspaces"> | undefined) {
  if (!workspaceId) return undefined;
  const workspace = await ctx.db.get(workspaceId);
  if (workspace?.ownerAccountId === actor.accountId) return workspaceId;
  const link = await linkOf(ctx, actor.accountId, workspaceId);
  return link?.workspaceId;
}

export type FrozenArtifact = {
  blueprintKey: string;
  title: string;
  summary?: string;
  content: unknown;
  tags: string[];
  nativeFormat?: string;
  /** A copy of a saved visual is one too. */
  contextSummary?: string;
};

/** The artifact as it stands now, as a sent copy or hand-in keeps it. */
export function frozenOf(artifact: Doc<"spectraArtifacts">): FrozenArtifact {
  if (artifact.storageHome === "device")
    throw new Error("SHARING_ON_DEVICE: This is kept on your computer. Move it online first, from Share.");
  return {
    blueprintKey: artifact.blueprintKey,
    title: artifact.title,
    ...(artifact.summary ? { summary: artifact.summary } : {}),
    content: artifact.content ?? null,
    tags: artifact.tags ?? [],
    ...(artifact.nativeFormat ? { nativeFormat: artifact.nativeFormat } : {}),
    ...(isSavedVisual(artifact) ? { contextSummary: artifact.createdFrom!.contextSummary! } : {}),
  };
}

/**
 * Frozen once into the snapshot store (counted once, however many read it).
 * The row that keeps the ref must be written in the same mutation: a release
 * recounts references from the rows that hold them.
 */
export async function freezeArtifact(ctx: MutationCtx, artifact: Doc<"spectraArtifacts">) {
  const retained = await retainSnapshotObject(ctx, artifact.schoolId, frozenOf(artifact), "content_addressed");
  return { snapshotRef: retained.snapshotRef, byteLength: retained.byteLength };
}

export function asFrozen(payload: unknown): FrozenArtifact {
  const value = (payload && typeof payload === "object" ? payload : {}) as Partial<FrozenArtifact>;
  return {
    blueprintKey: typeof value.blueprintKey === "string" ? value.blueprintKey : "document",
    title: typeof value.title === "string" ? value.title : "Untitled",
    ...(typeof value.summary === "string" ? { summary: value.summary } : {}),
    content: value.content ?? null,
    tags: Array.isArray(value.tags) ? value.tags.filter((tag): tag is string => typeof tag === "string") : [],
    ...(typeof value.nativeFormat === "string" ? { nativeFormat: value.nativeFormat } : {}),
    ...(typeof value.contextSummary === "string" ? { contextSummary: value.contextSummary } : {}),
  };
}

export async function personOf(ctx: Ctx, accountId: Id<"accounts">) {
  const account = await ctx.db.get(accountId);
  return { accountId, name: account?.name?.trim() || "Someone", avatarUrl: account?.avatarUrl };
}
