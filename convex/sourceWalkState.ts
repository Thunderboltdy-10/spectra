/*
 * A folder walk as it is stored on a synced folder's row, as it starts
 * (src/lib/connectors/folder-walk.ts reads it). Apart from the modules that
 * start walks, so each of them can use it.
 */

/** `news`: only these folders are gone through. Without it, everything from the top. */
export function freshWalk(
  rootId: string, rootNodeId: string, rootName: string, at = Date.now(),
  news?: ReadonlyArray<{ id: string; nodeId: string; depth: number }>,
) {
  const folders = news?.length ? news : [{ id: rootId, nodeId: rootNodeId, depth: 0 }];
  return JSON.stringify({
    rootId, rootName: rootName.slice(0, 200), ...(news?.length ? { partial: true } : {}), queue: folders.map(({ id, depth }) => ({ id, depth })),
    made: { ...Object.fromEntries(folders.map(({ id, nodeId }) => [id, nodeId])), [rootId]: rootNodeId }, pending: {},
    taken: 0, folders: 0, left: { projects: [], other: 0, overLimit: 0, tooDeep: 0 }, startedAt: at,
  });
}
