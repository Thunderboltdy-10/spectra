import type { QuickViewKey, TreeNode } from "../organization/tree-client";

/*
 * Lists, quick views and name search over the Library index on the device
 * (06, "Loading fast"). The same functions run on the page and in the worker,
 * and they order rows the way the server's queries do, so the first paint from
 * the index and the live answer that follows agree.
 */

export type IndexRow = TreeNode & { parentPath?: string[] };

type Filters = { typeFilter?: string; hiddenTypes?: readonly string[] };

export type IndexRequest =
  | ({
      kind: "children";
      parentId: string | null;
      sortKey?: "manual" | "name" | "updated" | "type" | "size";
      /** Folders and workspaces alone. */
      containers?: boolean;
      direction?: "asc" | "desc";
      withoutThreads?: boolean;
    } & Filters)
  | ({ kind: "search"; term: string; kinds?: readonly TreeNode["kind"][]; scopeNodeId?: string | null } & Filters)
  | ({ kind: "quick"; view: QuickViewKey; kinds?: readonly TreeNode["kind"][]; scopeNodeId?: string | null } & Filters);

/** More than this and the work moves to a worker, so typing never waits. */
export const WORKER_THRESHOLD = 2_000;
/** What a first paint shows before the live page lands. */
export const INDEX_ANSWER_LIMIT = 100;

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function passes(row: IndexRow, filters: Filters) {
  if (filters.typeFilter && filters.typeFilter !== "all" && row.typeKey !== filters.typeFilter) return false;
  return !(row.typeKey && filters.hiddenTypes?.includes(row.typeKey));
}

/** The names above a row, top first, or null when a parent isn't in the index. */
export function pathOf(rows: ReadonlyMap<string, IndexRow>, row: IndexRow): IndexRow[] | null {
  const path: IndexRow[] = [];
  let parentId = row.parentId;
  for (let depth = 0; parentId && depth < 64; depth++) {
    const parent = rows.get(parentId);
    if (!parent) return null;
    path.unshift(parent);
    parentId = parent.parentId;
  }
  return path;
}

function withinScope(rows: ReadonlyMap<string, IndexRow>, row: IndexRow, scopeNodeId: string | null | undefined) {
  const path = pathOf(rows, row);
  if (!path) return null;
  if (scopeNodeId && !path.some((node) => node.nodeId === scopeNodeId)) return null;
  return path;
}

/** How a name answers a search: whole-word starts first, like the server's ranking. */
function searchRank(name: string, words: string[]) {
  const lower = name.toLowerCase();
  let rank = 0;
  for (const word of words) {
    const at = lower.indexOf(word);
    if (at < 0) return -1;
    rank += at === 0 ? 3 : /[\s\-_.(]/.test(lower[at - 1] ?? "") ? 2 : 1;
  }
  return rank;
}

function children(rows: ReadonlyMap<string, IndexRow>, request: Extract<IndexRequest, { kind: "children" }>) {
  const list = [...rows.values()].filter(
    (row) =>
      row.parentId === request.parentId &&
      row.trashedAt === undefined &&
      !row.tucked &&
      !(request.withoutThreads && row.kind === "thread") &&
      !(request.containers && row.kind !== "folder" && row.kind !== "workspace") &&
      passes(row, request),
  );
  const sortKey = request.sortKey ?? "manual";
  const sign = (request.direction ?? "asc") === "desc" ? -1 : 1;
  if (sortKey === "manual") return list.sort((a, b) => byText(a.orderKey, b.orderKey));
  if (sortKey === "updated") return list.sort((a, b) => sign * (a.activityAt - b.activityAt));
  if (sortKey === "size") return list.sort((a, b) => sign * ((a.size ?? -1) - (b.size ?? -1)));
  if (sortKey === "type")
    return list.sort((a, b) => sign * (byText(a.typeKey ?? "", b.typeKey ?? "") || byText(a.name, b.name)));
  return list.sort((a, b) => sign * byText(a.name, b.name));
}

/** A work someone else owns is listed by the live query only, after its access is checked. */
const readableHere = (row: IndexRow) => row.kind !== "work" || !row.source || (row.source.available && row.source.owned);

function search(rows: ReadonlyMap<string, IndexRow>, request: Extract<IndexRequest, { kind: "search" }>) {
  const words = request.term.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const found: Array<{ row: IndexRow; rank: number }> = [];
  for (const row of rows.values()) {
    if (row.trashedAt !== undefined || (request.kinds && !request.kinds.includes(row.kind)) || !passes(row, request)) continue;
    const rank = searchRank(row.name, words);
    if (rank < 0) continue;
    const path = withinScope(rows, row, request.scopeNodeId);
    if (!path) continue;
    found.push({ row: { ...row, parentPath: path.map((node) => node.name) }, rank });
  }
  return found
    .sort((a, b) => b.rank - a.rank || b.row.activityAt - a.row.activityAt)
    .map((entry) => entry.row);
}

function quick(rows: ReadonlyMap<string, IndexRow>, request: Extract<IndexRequest, { kind: "quick" }>) {
  const list: IndexRow[] = [];
  for (const row of rows.values()) {
    if (row.trashedAt !== undefined || row.kind === "link" || (request.kinds && !request.kinds.includes(row.kind))) continue;
    if (!passes(row, request) || !readableHere(row)) continue;
    if (request.view === "favorites" && !row.pinned) continue;
    if (request.view === "shared" && row.source?.shared !== true) continue;
    const path = withinScope(rows, row, request.scopeNodeId);
    if (!path) continue;
    list.push({ ...row, parentPath: path.map((node) => node.name) });
  }
  return request.view === "favorites"
    ? list.sort((a, b) => byText(a.name, b.name))
    : list.sort((a, b) => b.activityAt - a.activityAt);
}

/** One answer from the index, cut to what a first paint shows. */
export function answerFromIndex(rows: ReadonlyMap<string, IndexRow>, request: IndexRequest, limit = INDEX_ANSWER_LIMIT) {
  const answer = request.kind === "children" ? children(rows, request) : request.kind === "search" ? search(rows, request) : quick(rows, request);
  return answer.slice(0, limit);
}

/** A stable key for a request, so equal requests share one answer. */
export function requestKey(request: IndexRequest) {
  return JSON.stringify(request);
}
