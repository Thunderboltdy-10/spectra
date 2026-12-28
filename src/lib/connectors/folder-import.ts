import "server-only";

import { convexMutation, convexQuery } from "@/lib/convex-server";
import { WALK_LANES, leftOutNote, startWalk, walkRound, walkStateOf, type WalkPort, type WalkState } from "@/lib/connectors/folder-walk";

/*
 * A folder from OneDrive or Google Drive, brought in whole (folder-walk.ts)
 * over as many rounds as it takes. The first request only makes the Library
 * folder and the walk, so the Add sheet closes at once. The server then goes
 * on with a synced folder by itself, round after round (walk-job.ts), several
 * files at a time, each one in the Library the moment it is in. Its walk is
 * kept on its row, so where the server can't go on (the person signed out
 * everywhere) whichever Spectra is open does (connectors/source-walks.tsx); a
 * copy carries its walk in the request.
 */

/** A round asked for by an open Spectra: about this long, at most this many files. */
export const WALK_ROUND = { ms: 45_000, files: 150 };
/** A round on the server, inside the five minutes a request may take. */
export const WALK_SERVER_ROUND = { ms: 200_000, files: 1_500 };
/** Where a round has got to is kept this often, so little is gone over again if it is cut off. */
const SAVE_EVERY_MS = 10_000;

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
  /** The folders above it in its drive, nearest first: one a computer syncs is recognised (convex/nestedSources.ts). */
  above?: Array<{ placeKey?: string; driveKey?: string; rest: string[] }>;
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
    ...(input.above ? { above: input.above } : {}),
  });
  const state = startWalk(input.folder.id, begun.rootNodeId, name);
  await convexMutation("sourceMounts:saveWalk", { sourceMountId: begun.sourceMountId, state: JSON.stringify(state), startedAt: state.startedAt });
  return { folderNodeId: begun.rootNodeId, sourceMountId: begun.sourceMountId, walk: undefined, more: true };
}

/** The provider asked for a pause: that is waited, and isn't a failure of the folder. */
const pauseOf = (error: unknown) => {
  const seconds = /^RATE_LIMITED:(\d+)/.exec(error instanceof Error ? error.message : String(error))?.[1];
  return seconds ? Math.max(15_000, Number(seconds) * 1_000) : undefined;
};

const linesOf = (text: string | undefined) => (text ? text.split("\n") : []);

const codeOf = (error: unknown) => (error instanceof Error ? error.message : String(error)).split(":")[0]!.slice(0, 60) || "FAILED";

/**
 * A round of a synced folder's walk failed: the row says so and the walk
 * waits longer each time (sourceMounts:walkFailed). Also for a failure before
 * the round could start, such as an account that was signed out.
 */
export async function recordWalkFailure(sourceMountId: string, error: unknown, state?: WalkState) {
  const pauseMs = pauseOf(error);
  await convexMutation("sourceMounts:walkFailed", {
    sourceMountId, code: codeOf(error), ...(state ? { state: JSON.stringify(state) } : {}), ...(pauseMs ? { pauseMs } : {}),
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
  /** `marks`: what each PDF or picture already in held, by its id at the source. */
  port: (marks: Readonly<Record<string, string>>) => WalkPort;
  budget?: { ms: number; files: number };
}) {
  let state: WalkState | null;
  let known = new Set<string>();
  let marks: Record<string, string> = {};
  let bringIn: ReadonlySet<string> | undefined;
  if (input.sourceMountId) {
    const claimed = await convexMutation<Record<string, unknown>, { state: string; bringIn?: string[] } | null>("sourceMounts:claimWalk", { sourceMountId: input.sourceMountId });
    if (!claimed) return { busy: true, added: 0, failed: 0, more: false, folderNodeId: null };
    state = walkStateOf(claimed.state);
    bringIn = new Set(claimed.bringIn ?? []);
    const seen = await convexQuery<Record<string, unknown>, { linkedText: string; marksText: string } | null>("sourceMounts:known", { sourceMountId: input.sourceMountId });
    known = new Set(linesOf(seen?.linkedText));
    marks = Object.fromEntries(linesOf(seen?.marksText).map((line) => [line.slice(0, line.indexOf("\t")), line.slice(line.indexOf("\t") + 1)]));
  } else {
    state = walkStateOf(input.walk);
  }
  if (!state) throw new Error("CONNECTOR_REQUEST_INVALID");
  const folderNodeId = state.made[state.rootId] ?? null;
  let round: Awaited<ReturnType<typeof walkRound>>;
  try {
    round = await walkRound(state, input.port(marks), known, {
      ...(input.budget ?? WALK_ROUND), lanes: WALK_LANES, saveEvery: SAVE_EVERY_MS, bringIn,
      // Kept as it goes. A folder let go of or paused meanwhile ends the round.
      ...(input.sourceMountId ? {
        onProgress: async (at) => (await convexMutation<Record<string, unknown>, { going: boolean }>("sourceMounts:saveWalk", {
          sourceMountId: input.sourceMountId, state: JSON.stringify(at), startedAt: at.startedAt, round: true, hold: true,
        })).going,
      } : {}),
    });
  } catch (error) {
    if (input.sourceMountId) await recordWalkFailure(input.sourceMountId, error, state);
    throw error;
  }
  const stuck = round.added === 0 && round.failed > 0;
  if (input.sourceMountId) {
    if (stuck) await convexMutation("sourceMounts:walkFailed", { sourceMountId: input.sourceMountId, code: "FILES_FAILED", state: JSON.stringify(state) });
    else if (round.more) await convexMutation("sourceMounts:saveWalk", { sourceMountId: input.sourceMountId, state: JSON.stringify(state), startedAt: state.startedAt, round: true });
    else await convexMutation("sourceMounts:saveWalk", { sourceMountId: input.sourceMountId, note: leftOutNote(state.left) ?? "", aside: state.aside ?? [], startedAt: state.startedAt, taken: state.taken, round: true });
  }
  return {
    busy: false,
    added: round.added,
    failed: round.failed,
    more: round.more,
    stuck,
    folderNodeId,
    // A copy is never asked about: its note says what stayed out.
    note: round.more ? undefined : leftOutNote(state.left, input.sourceMountId ? [] : state.aside),
    /** Every file this walk brought in so far, over all its rounds. */
    taken: state.taken,
    // A copy has no row to keep its walk: the page carries it to the next round.
    walk: !input.sourceMountId && round.more ? JSON.stringify(state) : undefined,
  };
}
