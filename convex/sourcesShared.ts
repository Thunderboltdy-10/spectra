import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { MOUNT_READ } from "./sourceMountsShared";
import { abilityStates } from "./connectionsShared";

/*
 * Sources and routes (docs/workspace/02-sync.md, "Sources and routes"). A
 * source is what a person syncs: a OneDrive folder, a Drive folder, a Notion
 * page, a folder on a computer. A route is how it travels: online through a
 * connected account (`sourceMounts`), or through a computer's Bridge
 * (`bridgeMounts`). The Library folder is the source's, whatever route fills
 * it, so switching route or account keeps every work where it is.
 *
 * Kept apart from sources.ts so the sync modules can ask "may this route
 * write?" without importing the org-tree triggers.
 */

type Reader = Pick<QueryCtx, "db">;
type Writer = Pick<MutationCtx, "db">;

/** A route switched away from stays this long, to switch back to. */
export const FORMER_ROUTE_MS = 180 * 24 * 60 * 60_000;

export type Writes = "online" | "computer";

export type SourceRoutes = {
  /** Online routes in use (not switched away from). */
  online: Doc<"sourceMounts">[];
  /** Online routes switched away from, newest first: what "Switch back" offers. */
  former: Doc<"sourceMounts">[];
  computer: Doc<"bridgeMounts">[];
  /** Routes that can carry a change right now. */
  liveOnline: Doc<"sourceMounts">[];
  liveComputer: Doc<"bridgeMounts">[];
};

export async function routesOf(ctx: Reader, sourceId: Id<"sources">): Promise<SourceRoutes> {
  const [mounts, computer] = await Promise.all([
    ctx.db.query("sourceMounts").withIndex("by_source", (q) => q.eq("sourceId", sourceId)).take(20),
    ctx.db.query("bridgeMounts").withIndex("by_source", (q) => q.eq("sourceId", sourceId)).take(20),
  ]);
  const online = mounts.filter((mount) => mount.retiredAt === undefined);
  const former = mounts.filter((mount) => mount.retiredAt !== undefined && Date.now() - mount.retiredAt < FORMER_ROUTE_MS)
    .sort((a, b) => (b.retiredAt ?? 0) - (a.retiredAt ?? 0));
  const connections = await Promise.all(online.map((mount) => ctx.db.get(mount.connectionId)));
  // An account with Files switched off carries nothing: writing moves to a computer if there is one.
  const liveOnline = online.filter((mount, index) => {
    const connection = connections[index];
    return mount.state === "active" && connection?.state === "active" && abilityStates(connection).files === "on";
  });
  const liveComputer = computer.filter((mount) => mount.state === "active" && mount.removedInSpectraAt === undefined);
  return { online, former, computer: computer.filter((mount) => mount.state !== "revoked"), liveOnline, liveComputer };
}

/**
 * Which route writes. Both there: the source's choice (online unless the
 * person picked the computer). Only one there: that one, so writing moves by
 * itself when a computer is removed or an account signs out.
 */
export function writerOf(source: Pick<Doc<"sources">, "writer">, routes: Pick<SourceRoutes, "liveOnline" | "liveComputer">): Writes | null {
  const online = routes.liveOnline.length > 0;
  const computer = routes.liveComputer.length > 0;
  if (online && computer) return source.writer;
  return online ? "online" : computer ? "computer" : null;
}

/** The sources one source shares a drive's folders with: those around it, and those inside any of them, itself first. */
export async function familyOf(ctx: Reader, source: Doc<"sources">): Promise<Doc<"sources">[]> {
  const found = new Map([[source._id, source]]);
  let above = source.partOf ? await ctx.db.get(source.partOf) : null;
  for (let hops = 0; above && !found.has(above._id) && hops < 8; hops += 1) {
    found.set(above._id, above);
    above = above.partOf ? await ctx.db.get(above.partOf) : null;
  }
  const queue = [...found.keys()];
  while (queue.length && found.size < 40) {
    const outer = queue.shift()!;
    const inside = await ctx.db.query("sources").withIndex("by_part_of", (q) => q.eq("partOf", outer)).take(40);
    for (const entry of inside) {
      if (found.has(entry._id)) continue;
      found.set(entry._id, entry);
      queue.push(entry._id);
    }
  }
  return [...found.values()].filter((entry) => entry.accountId === source.accountId);
}

/** Which side writes a file two nested folders share: online, unless the person chose the computer for either. */
const nestedWriter = (a: Doc<"sources">, b: Doc<"sources">): Writes =>
  [a, b].some((source) => source.writerChosenAt !== undefined && source.writer === "computer") ? "computer" : "online";

/**
 * Whether Spectra may write this work's file on a computer now. Not while the
 * same file is linked online through the same source and online writes: the
 * drive's own app brings that change down, and writing both makes the
 * provider keep two copies. The same goes for a file whose computer folder
 * lies inside, or around, the folder it is linked through (nestedSources.ts).
 */
export async function computerMayWrite(ctx: Reader, workId: Id<"spectraArtifacts">, mount: Pick<Doc<"bridgeMounts">, "sourceId"> | null | undefined) {
  if (!mount?.sourceId) return true;
  const bindings = await ctx.db.query("cloudBindings").withIndex("by_work", (q) => q.eq("workId", workId)).take(10);
  if (!bindings.some((binding) => binding.sourceMountId)) return true;
  const source = await ctx.db.get(mount.sourceId);
  if (!source) return true;
  const routes = await routesOf(ctx, source._id);
  const online = new Set(routes.liveOnline.map((route) => route._id));
  if (bindings.some((binding) => binding.sourceMountId && online.has(binding.sourceMountId))) return writerOf(source, routes) !== "online";
  const family = (await familyOf(ctx, source)).slice(1);
  for (const other of family) {
    const live = new Set((await routesOf(ctx, other._id)).liveOnline.map((route) => route._id));
    if (bindings.some((binding) => binding.sourceMountId && live.has(binding.sourceMountId))) return nestedWriter(source, other) !== "online";
  }
  return true;
}

/**
 * Whether a link may send Spectra's changes to its provider now. A route
 * switched away from never does; one whose source writes through a computer
 * that has this file leaves it to the computer.
 */
export async function onlineMayWrite(ctx: Reader, binding: Pick<Doc<"cloudBindings">, "sourceMountId" | "workId">) {
  if (!binding.sourceMountId) return true;
  const mount = await ctx.db.get(binding.sourceMountId);
  if (!mount) return true;
  if (mount.retiredAt !== undefined) return false;
  if (!mount.sourceId) return true;
  const locals = await ctx.db.query("workReplicas")
    .withIndex("by_work_kind", (q) => q.eq("workId", binding.workId).eq("kind", "local")).take(10);
  if (!locals.length) return true;
  const source = await ctx.db.get(mount.sourceId);
  if (!source) return true;
  const routes = await routesOf(ctx, source._id);
  const computer = new Set(routes.liveComputer.map((route) => route._id));
  if (locals.some((replica) => replica.mountId && computer.has(replica.mountId))) return writerOf(source, routes) !== "computer";
  for (const other of (await familyOf(ctx, source)).slice(1)) {
    const live = new Set((await routesOf(ctx, other._id)).liveComputer.map((route) => route._id));
    if (locals.some((replica) => replica.mountId && live.has(replica.mountId))) return nestedWriter(source, other) !== "computer";
  }
  return true;
}

export type Place = { placeKey?: string; driveKey?: string };

/** Two places that name their drives name different drives: never one source. */
export function otherDrive(source: Pick<Doc<"sources">, "driveKey">, place: Place) {
  return Boolean(source.driveKey && place.driveKey && source.driveKey !== place.driveKey);
}

/**
 * The source already at a place in a drive, if any. By the drive and path
 * first (`driveKey`), then by the path alone for an older Bridge or a source
 * made before drive keys, unless both name their drives and they differ.
 */
export async function sourceAtPlace(ctx: Reader, accountId: Id<"accounts">, place: Place) {
  if (place.driveKey) {
    const same = await ctx.db.query("sources").withIndex("by_account_drive", (q) => q.eq("accountId", accountId).eq("driveKey", place.driveKey)).first();
    if (same) return same;
  }
  if (!place.placeKey) return null;
  const candidates = await ctx.db.query("sources").withIndex("by_account_place", (q) => q.eq("accountId", accountId).eq("placeKey", place.placeKey)).take(10);
  return candidates.find((source) => !otherDrive(source, place)) ?? null;
}

/** What a route adds to its source's place: the keys it knows that the source doesn't yet. */
function placePatch(source: Pick<Doc<"sources">, "placeKey" | "driveKey">, place: Place) {
  const patch: Partial<Doc<"sources">> = {};
  if (!source.placeKey && place.placeKey) patch.placeKey = place.placeKey;
  if (!source.driveKey && place.driveKey) patch.driveKey = place.driveKey;
  return patch;
}

async function liveFolder(ctx: Reader, id: Id<"orgNodes"> | undefined) {
  const node = id ? await ctx.db.get(id) : null;
  return node && node.deletedAt === undefined ? node : null;
}

/**
 * The source an online route joins: the one named (a switch of account), or
 * the one at the same place in the drive (the same OneDrive folder a computer
 * syncs). Null for a source of its own.
 */
export async function joinableSource(ctx: Reader, accountId: Id<"accounts">, input: Place & { joinSourceId?: Id<"sources"> }) {
  const named = input.joinSourceId ? await ctx.db.get(input.joinSourceId) : null;
  if (named && named.accountId === accountId) return named;
  return sourceAtPlace(ctx, accountId, input);
}

/** The Library folder a source fills, while it is there. */
export async function sourceRoot(ctx: Reader, source: Pick<Doc<"sources">, "rootNodeId"> | null) {
  return source ? liveFolder(ctx, source.rootNodeId) : null;
}

/**
 * An online route takes its place in a source: the one it joins, or a new
 * one. Microsoft first: a route that joins a computer's source writes, unless
 * the person chose the computer.
 */
export async function attachOnlineRoute(
  ctx: Writer,
  mount: Doc<"sourceMounts">,
  input: Place & { joinSourceId?: Id<"sources"> },
) {
  const at = Date.now();
  const source = await joinableSource(ctx, mount.accountId, input);
  const keys = {
    ...(input.placeKey ? { placeKey: input.placeKey } : {}),
    ...(input.driveKey ? { driveKey: input.driveKey } : {}),
  };
  if (!source) {
    const sourceId = await ctx.db.insert("sources", {
      accountId: mount.accountId, title: mount.rootTitle, rootNodeId: mount.rootNodeId, ...keys, writer: "online", createdAt: at, updatedAt: at,
    });
    await ctx.db.patch(mount._id, { sourceId, ...keys });
    return sourceId;
  }
  await ctx.db.patch(mount._id, { sourceId: source._id, ...keys });
  const patch: Partial<Doc<"sources">> = placePatch(source, input);
  if (source.writerChosenAt === undefined && source.writer !== "online")
    Object.assign(patch, { writer: "online" as const, writerNote: "online-joined", writerChangedAt: at });
  if (!(await liveFolder(ctx, source.rootNodeId))) patch.rootNodeId = mount.rootNodeId;
  if (Object.keys(patch).length) await ctx.db.patch(source._id, { ...patch, updatedAt: at });
  return source._id;
}

/**
 * A computer's synced folder takes its place in a source: its twin's (the
 * same folder on another computer), the one at the same place in its drive,
 * the one filling the same Library folder, or a new one. A single file picked
 * on its own is not a source.
 */
export async function attachComputerRoute(ctx: Writer, mount: Doc<"bridgeMounts">) {
  if (mount.selectedFile || mount.state === "revoked") return mount.sourceId ?? null;
  const at = Date.now();
  const place: Place = { placeKey: mount.cloudKey, driveKey: mount.driveKey };
  let source = mount.sourceId ? await ctx.db.get(mount.sourceId) : null;
  if (source && mount.cloudKey && source.placeKey && source.placeKey !== mount.cloudKey) source = null;
  if (source && otherDrive(source, place)) source = null;
  if (!source && mount.linkedToMountId) {
    const linked = await ctx.db.get(mount.linkedToMountId);
    if (linked?.sourceId) source = await ctx.db.get(linked.sourceId);
  }
  if (source && otherDrive(source, place)) source = null;
  if (!source) source = await sourceAtPlace(ctx, mount.accountId, place);
  if (!source && mount.rootOrgNodeId)
    source = await ctx.db.query("sources").withIndex("by_root_node", (q) => q.eq("rootNodeId", mount.rootOrgNodeId)).first();
  if (source && source.accountId !== mount.accountId) source = null;
  if (!source) {
    const sourceId = await ctx.db.insert("sources", {
      accountId: mount.accountId, title: mount.rootLabel, rootNodeId: mount.rootOrgNodeId,
      ...(mount.cloudKey ? { placeKey: mount.cloudKey } : {}), ...(mount.driveKey ? { driveKey: mount.driveKey } : {}),
      writer: "computer", createdAt: at, updatedAt: at,
    });
    await ctx.db.patch(mount._id, { sourceId });
    return sourceId;
  }
  if (mount.sourceId !== source._id) await ctx.db.patch(mount._id, { sourceId: source._id });
  const patch = placePatch(source, place);
  if (Object.keys(patch).length) await ctx.db.patch(source._id, { ...patch, updatedAt: at });
  return source._id;
}

// ------------------------------------------------------------ the same file

/** Office files online: which kind of work each becomes. */
const ONLINE_BLUEPRINTS = new Set(["document", "sheets", "presentation"]);

export type SameFile =
  /** This source already has it as a work the route can link to. */
  | { match: "link"; workId: Id<"spectraArtifacts"> }
  /** This source already has it through a computer: it stays with that route. */
  | { match: "computer"; workId: Id<"spectraArtifacts"> }
  /** A PDF or picture this source already has. */
  | { match: "resource"; workId: Id<"spectraArtifacts"> }
  /** The account already has it somewhere else. */
  | { match: "elsewhere"; workId: Id<"spectraArtifacts">; title: string; placeName?: string };

async function isUnder(ctx: Reader, nodeId: Id<"orgNodes"> | undefined, rootId: Id<"orgNodes">) {
  let current = nodeId ? await ctx.db.get(nodeId) : null;
  for (let hops = 0; current && hops < 16; hops++) {
    if (current._id === rootId) return true;
    current = current.parentId ? await ctx.db.get(current.parentId) : null;
  }
  return false;
}

async function workNode(ctx: Reader, accountId: Id<"accounts">, workId: Id<"spectraArtifacts">) {
  return ctx.db.query("orgNodes")
    .withIndex("by_account_kind_source", (q) => q.eq("accountId", accountId).eq("kind", "work").eq("sourceId", String(workId)))
    .filter((q) => q.eq(q.field("deletedAt"), undefined))
    .first();
}

/**
 * Looks for a file Spectra already has before an online route brings it in
 * (sources and routes: "the same file is found, never brought in twice").
 * By its bytes first, anywhere in the account; then, for a route that joined
 * an existing source, by its name in the folder it lands in. A match inside
 * the source is the same file; one outside it is only reported.
 */
export async function findSameFile(
  ctx: Reader,
  input: {
    accountId: Id<"accounts">;
    provider: Doc<"sourceMounts">["provider"];
    mount?: Doc<"sourceMounts"> | null;
    parentNodeId?: Id<"orgNodes"> | null;
    title: string;
    sha256?: string;
    want: "work" | "resource";
    /** The kind of work the file becomes (document, sheets, presentation): only one of that kind can take its link. */
    blueprint?: string;
  },
): Promise<SameFile | null> {
  const source = input.mount?.sourceId ? await ctx.db.get(input.mount.sourceId) : null;
  const family = source ? await familyOf(ctx, source) : [];
  // Its own Library folder, and those of folders synced another way inside it or around it.
  const roots = (await Promise.all(family.map((entry) => sourceRoot(ctx, entry)))).flatMap((root) => (root ? [root._id] : []));
  const routes = source ? await routesOf(ctx, source._id) : null;
  const joined = Boolean(family.length > 1 || (routes && (routes.former.length || routes.computer.length || routes.online.length > 1)));
  const candidates = new Map<Id<"spectraArtifacts">, { byHash: boolean; local: boolean }>();
  if (input.sha256 && /^[a-f0-9]{64}$/.test(input.sha256)) {
    const [prints, locals] = await Promise.all([
      ctx.db.query("nativeFingerprints").withIndex("by_account_hash", (q) => q.eq("accountId", input.accountId).eq("sha256", input.sha256!)).take(10),
      ctx.db.query("workReplicas").withIndex("by_account_content_hash", (q) => q.eq("accountId", input.accountId).eq("contentHash", input.sha256!)).take(10),
    ]);
    for (const row of prints) candidates.set(row.workId, { byHash: true, local: false });
    for (const row of locals) if (row.kind === "local") candidates.set(row.workId, { byHash: true, local: true });
  }
  if (joined && input.parentNodeId && roots.length) {
    const named = await ctx.db.query("orgNodes")
      .withIndex("by_account_parent_live_name", (q) => q.eq("accountId", input.accountId).eq("parentId", input.parentNodeId!).eq("deletedAt", undefined).eq("name", input.title))
      .take(5);
    for (const node of named) {
      if (node.kind !== "work") continue;
      const workId = node.sourceId ? ctx.db.normalizeId("spectraArtifacts", node.sourceId) : null;
      if (workId && !candidates.has(workId)) candidates.set(workId, { byHash: false, local: false });
    }
  }
  let elsewhere: SameFile | null = null;
  for (const [workId, how] of candidates) {
    const work = await ctx.db.get(workId);
    if (!work || work.ownerAccountId !== input.accountId || work.status === "deleted") continue;
    const node = await workNode(ctx, input.accountId, workId);
    if (!node) continue;
    let inSource = false;
    for (const root of roots) inSource ||= await isUnder(ctx, node.parentId ?? undefined, root);
    if (!inSource) {
      if (how.byHash && !elsewhere) {
        const place = node.parentId ? await ctx.db.get(node.parentId) : null;
        elsewhere = { match: "elsewhere", workId, title: work.title, ...(place ? { placeName: place.name } : {}) };
      }
      continue;
    }
    if (input.want === "resource") {
      if (work.blueprintKey === "resource") return { match: "resource", workId };
      continue;
    }
    // Linked to another file of this provider: a different file with the same content or name.
    const bound = await ctx.db.query("cloudBindings").withIndex("by_work", (q) => q.eq("workId", workId)).take(10);
    if (bound.some((binding) => binding.provider === input.provider)) continue;
    if (ONLINE_BLUEPRINTS.has(work.blueprintKey) && (!input.blueprint || input.blueprint === work.blueprintKey)) return { match: "link", workId };
    if (how.local || work.blueprintKey === "resource") return { match: "computer", workId };
  }
  return elsewhere;
}

/** Remembers a file's bytes for the work it became or joined. */
export async function rememberFingerprint(ctx: Writer, input: { accountId: Id<"accounts">; workId: Id<"spectraArtifacts">; sha256?: string; size?: number }) {
  if (!input.sha256 || !/^[a-f0-9]{64}$/.test(input.sha256)) return;
  const known = await ctx.db.query("nativeFingerprints").withIndex("by_work", (q) => q.eq("workId", input.workId)).take(20);
  if (known.some((row) => row.sha256 === input.sha256)) return;
  // A work keeps its latest few: an older one still finds it, the oldest goes.
  for (const row of known.sort((a, b) => a.createdAt - b.createdAt).slice(0, Math.max(0, known.length - 4))) await ctx.db.delete(row._id);
  await ctx.db.insert("nativeFingerprints", {
    accountId: input.accountId, workId: input.workId, sha256: input.sha256,
    ...(input.size !== undefined ? { size: input.size } : {}), createdAt: Date.now(),
  });
}

/**
 * A file a computer found that the same source already has online: the
 * work it is. The computer's copy then stays with the online route instead of
 * becoming a second work. By its bytes, or by its path in the source.
 */
export async function sameFileOnline(
  ctx: Reader,
  input: { accountId: Id<"accounts">; mount: Pick<Doc<"bridgeMounts">, "sourceId">; relativePath: string; title: string; contentHash?: string },
) {
  if (!input.mount.sourceId) return null;
  const own = await ctx.db.get(input.mount.sourceId);
  const routes = await routesOf(ctx, input.mount.sourceId);
  const nested = own ? (await Promise.all((await familyOf(ctx, own)).slice(1).map((entry) => routesOf(ctx, entry._id)))).flatMap((entry) => entry.online) : [];
  if (!routes.online.length && !nested.length) return null;
  const online = new Set([...routes.online, ...nested].map((route) => route._id));
  const linkedHere = async (workId: Id<"spectraArtifacts">) => {
    const bindings = await ctx.db.query("cloudBindings").withIndex("by_work", (q) => q.eq("workId", workId)).take(10);
    return bindings.some((binding) => binding.sourceMountId && online.has(binding.sourceMountId));
  };
  if (input.contentHash) {
    const prints = await ctx.db.query("nativeFingerprints")
      .withIndex("by_account_hash", (q) => q.eq("accountId", input.accountId).eq("sha256", input.contentHash!)).take(10);
    for (const row of prints) if (await linkedHere(row.workId)) return row.workId;
  }
  const parts = input.relativePath.replaceAll("\\", "/").split("/").filter(Boolean);
  parts.pop();
  const namedIn = async (folderId: Id<"orgNodes">) => {
    const named = await ctx.db.query("orgNodes")
      .withIndex("by_account_parent_live_name", (q) => q.eq("accountId", input.accountId).eq("parentId", folderId).eq("deletedAt", undefined).eq("name", input.title))
      .take(5);
    for (const node of named) {
      const workId = node.kind === "work" && node.sourceId ? ctx.db.normalizeId("spectraArtifacts", node.sourceId) : null;
      if (workId && (await linkedHere(workId))) return workId;
    }
    return null;
  };
  // A folder synced online inside this one, or around it: the Library folders they share are followed by name.
  if (nested.length && own?.rootNodeId) {
    let at: Id<"orgNodes"> | null = own.rootNodeId;
    for (const part of parts) {
      const next: Doc<"orgNodes"> | null = await ctx.db.query("orgNodes")
        .withIndex("by_account_parent_live_name", (q) => q.eq("accountId", input.accountId).eq("parentId", at).eq("deletedAt", undefined).eq("name", part))
        .filter((q) => q.eq(q.field("kind"), "folder")).first();
      at = next?._id ?? null;
      if (!at) break;
    }
    const found = at ? await namedIn(at) : null;
    if (found) return found;
  }
  for (const route of routes.online) {
    let folderId: Id<"orgNodes"> | undefined = route.rootNodeId;
    if (parts.length) {
      const path = `${route.rootTitle}/${parts.join("/")}`;
      const rows = await ctx.db.query("syncedFolders").withIndex("by_mount_external", (q) => q.eq("sourceMountId", route._id)).take(MOUNT_READ.folders);
      folderId = rows.find((row) => row.path.toLowerCase() === path.toLowerCase())?.nodeId;
    }
    const found = folderId ? await namedIn(folderId) : null;
    if (found) return found;
  }
  return null;
}
