import "server-only";

import { convexMutation, convexQuery } from "@/lib/convex-server";
import { leftOutNote, startWalk, walkRound, walkStateOf, type WalkPort, type WalkState } from "@/lib/connectors/folder-walk";

/*
 * A folder from OneDrive or Google Drive, brought in whole (folder-walk.ts)
 * over as many rounds as it takes. The first request only makes the Library
 * folder and the walk, so the Add sheet closes at once; every round after it
 * is one request from whichever Spectra is open (the background runner,
 * connectors/source-walks.ts). A synced folder keeps its walk on its row, so
 * a closed tab or another device goes on with it; a copy carries it in the
 * request.
 */

/** One round: about this long, at most this many files. */
export const WALK_ROUND = { ms: 45_000, files: 40 };

export type FolderStart = {
  connectionId: string;
  provider: "microsoft" | "google";
  folder: { id: string; name: string };
  copy: boolean;
  parentNodeId?: string;
  /** Where the folder is in its drive (sources): the same folder synced on a computer joins its source. */
  placeKey?: string;
  /** The same, with the drive itself in it (oneDriveDriveKey): tells two accounts' drives apart. */
  driveKey?: string;
  /** Switching a source to this account: the folder fills that source's Library folder. */
  joinSourceId?: string;
};

/** Makes the Library folder (and the synced folder's row) and the walk; nothing comes in yet. */
export async function startFolderImport(input: FolderStart) {
  const name = (input.folder.name || (input.provider === "microsoft" ? "OneDrive folder" : "Drive folder")).slice(0, 200);
  if (input.copy) {
    const made = await convexMutation<Record<string, unknown>, { nodeId: string }>("orgTree:createFolder", { name, parentId: input.parentNodeId ?? null });
    return { folderNodeId: made.nodeId, sourceMountId: null, walk: JSON.stringify(startWalk(input.folder.id, made.nodeId, name)), more: true };
  }
  const begun = await convexMutation<Record<string, unknown>, { rootNodeId: string; sourceMountId: string }>("sourceMounts:begin", {
    connectionId: input.connectionId, provider: input.provider, rootExternalId: input.folder.id, title: name, followsNew: true,
    ...(input.parentNodeId ? { parentNodeId: input.parentNodeId } : {}),
    ...(input.placeKey ? { placeKey: input.placeKey } : {}),
    ...(input.driveKey ? { driveKey: input.driveKey } : {}),
    ...(input.joinSourceId ? { joinSourceId: input.joinSourceId } : {}),
  });
  const state = startWalk(input.folder.id, begun.rootNodeId, name);
  await convexMutation("sourceMounts:saveWalk", { sourceMountId: begun.sourceMountId, state: JSON.stringify(state), startedAt: state.startedAt });
  return { folderNodeId: begun.rootNodeId, sourceMountId: begun.sourceMountId, walk: undefined, more: true };
}

const codeOf = (error: unknown) => (error instanceof Error ? error.message : String(error)).split(":")[0]!.slice(0, 60) || "FAILED";

/**
 * A round of a synced folder's walk failed: the row says so and the walk
 * waits longer each time (sourceMounts:walkFailed). Also for a failure before
 * the round could start, such as an account that was signed out.
 */
export async function recordWalkFailure(sourceMountId: string, error: unknown, state?: WalkState) {
  await convexMutation("sourceMounts:walkFailed", {
    sourceMountId, code: codeOf(error), ...(state ? { state: JSON.stringify(state) } : {}),
  }).catch(() => undefined);
}

/**
 * The next round of a walk. A synced folder's walk is taken from its row (and
 * held while the round runs); a copy's comes in `walk`. A round that brought
 * nothing in and failed on every file counts as failed, so a broken source
 * waits longer each time instead of going round and round.
 */
export async function continueFolderImport(input: {
  sourceMountId?: string;
  walk?: string;
  port: (state: WalkState) => WalkPort;
}) {
  let state: WalkState | null;
  let known = new Set<string>();
  if (input.sourceMountId) {
    const claimed = await convexMutation<Record<string, unknown>, { state: string } | null>("sourceMounts:claimWalk", { sourceMountId: input.sourceMountId });
    if (!claimed) return { busy: true, added: 0, failed: 0, more: false, folderNodeId: null };
    state = walkStateOf(claimed.state);
    const seen = await convexQuery<Record<string, unknown>, { linked: string[] } | null>("sourceMounts:known", { sourceMountId: input.sourceMountId });
    known = new Set(seen?.linked ?? []);
  } else {
    state = walkStateOf(input.walk);
  }
  if (!state) throw new Error("CONNECTOR_REQUEST_INVALID");
  const folderNodeId = state.made[state.rootId] ?? null;
  let round: Awaited<ReturnType<typeof walkRound>>;
  try {
    round = await walkRound(state, input.port(state), known, WALK_ROUND);
  } catch (error) {
    if (input.sourceMountId) await recordWalkFailure(input.sourceMountId, error, state);
    throw error;
  }
  const stuck = round.added === 0 && round.failed > 0;
  if (input.sourceMountId) {
    if (stuck) await convexMutation("sourceMounts:walkFailed", { sourceMountId: input.sourceMountId, code: "FILES_FAILED", state: JSON.stringify(state) });
    else if (round.more) await convexMutation("sourceMounts:saveWalk", { sourceMountId: input.sourceMountId, state: JSON.stringify(state), startedAt: state.startedAt });
    else await convexMutation("sourceMounts:saveWalk", { sourceMountId: input.sourceMountId, note: leftOutNote(state.left) ?? "", startedAt: state.startedAt, taken: state.taken });
  }
  return {
    busy: false,
    added: round.added,
    failed: round.failed,
    more: round.more,
    stuck,
    folderNodeId,
    note: round.more ? undefined : leftOutNote(state.left),
    /** Every file this walk brought in so far, over all its rounds. */
    taken: state.taken,
    // A copy has no row to keep its walk: the page carries it to the next round.
    walk: !input.sourceMountId && round.more ? JSON.stringify(state) : undefined,
  };
}
