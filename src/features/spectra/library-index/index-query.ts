import type { QuickViewKey, TreeNode } from "../organization/tree-client";
import { VISUAL, shownType } from "../../../../shared/saved-visual";
import { UNDATED } from "../../../../shared/work-edit";
import { typeById, type SearchType } from "./search-words";
import { foldWords, type Narrow } from "./understand";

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
  | ({
      kind: "search";
      /** The words to find in names; may be empty when `narrow` says the rest. */
      term: string;
      /** What else the search was understood to ask for (understand.ts). */
      narrow?: Narrow | null;
      kinds?: readonly TreeNode["kind"][];
      scopeNodeId?: string | null;
    } & Filters)
  | ({ kind: "quick"; view: QuickViewKey; kinds?: readonly TreeNode["kind"][]; scopeNodeId?: string | null } & Filters);

/** More than this and the work moves to a worker, so typing never waits. */
export const WORKER_THRESHOLD = 2_000;
/** What a first paint shows before the live page lands. */
export const INDEX_ANSWER_LIMIT = 100;

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const formatOf = (row: Pick<TreeNode, "source" | "target">) => row.source?.nativeFormat ?? row.target?.nativeFormat;

/** Whether a row is of a kind the reader wants in sight. */
export function passes(row: Pick<TreeNode, "typeKey" | "source" | "target">, filters: Filters) {
  const type = shownType(row.typeKey, formatOf(row));
  if (filters.typeFilter && filters.typeFilter !== "all" && type !== filters.typeFilter) return false;
  return !(type && filters.hiddenTypes?.includes(type));
}

/** The server knows both kinds kept as code by one name, so only both together are left out there; `passes` does the rest. */
export const hiddenThere = (hidden: readonly string[] | undefined) => {
  const both = hidden?.includes("code") && hidden.includes(VISUAL);
  const left = hidden?.filter((type) => type !== VISUAL && (both || type !== "code"));
  return left?.length ? left : undefined;
};
export const typeThere = (type: string | undefined) => (type === VISUAL ? "code" : type);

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
  // Accents say nothing: "calculo" finds "Cálculo".
  const lower = foldWords(name);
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

/** The extension a row's file has, or came from. */
function fileOf(row: IndexRow) {
  return (/\.([a-z0-9]{1,7})$/i.exec(row.name)?.[1] ?? formatOf(row) ?? "").toLowerCase();
}

function isType(row: IndexRow, type: SearchType) {
  const kind = row.kind === "link" ? row.target?.kind : row.kind;
  if (kind !== "work") return kind !== undefined && (type.kinds as readonly string[] | undefined)?.includes(kind) === true;
  const key = shownType(row.typeKey ?? row.target?.typeKey ?? row.source?.blueprintKey ?? "document", formatOf(row));
  return type.typeKeys?.includes(key) === true || type.files?.includes(fileOf(row)) === true;
}

/** Whether a row is of a kind the search named. */
export const isTypeAsked = (row: IndexRow, narrow: Narrow | null | undefined) =>
  narrow?.types?.some((id) => {
    const type = typeById(id);
    return type !== undefined && isType(row, type);
  }) === true;

/**
 * Whether a row is what was understood: the kind, the days, the space and the
 * work, all that were said. `above` holds the places over it, where they are known.
 */
export function fitsNarrow(row: IndexRow, narrow: Narrow, above: readonly string[] = []) {
  if (narrow.types && !isTypeAsked(row, narrow)) return false;
  if (narrow.spans && (row.activityAt <= UNDATED || !narrow.spans.some((span) => row.activityAt >= span.from && row.activityAt < span.to))) return false;
  if (narrow.spaceIds) {
    const inSpace = narrow.spaceIds.some((id) => id === row.nodeId || above.includes(id)) || narrow.workspaceIds?.includes(row.workspaceContextId ?? "") === true;
    if (!inSpace) return false;
  }
  return !narrow.artifactIds || narrow.artifactIds.includes(row.sourceId ?? row.target?.sourceId ?? "");
}

const wordsIn = (term: string) => foldWords(term).split(/\s+/).filter(Boolean);

/**
 * How well a row answers a search, -1 when it doesn't. With something
 * understood, a thing simply called what was typed still counts: under what was
 * meant, and above it when only days or a place were named ("May" finds "May
 * exams" before everything changed in May).
 */
export function answersSearch(row: IndexRow, term: string, narrow: Narrow | null | undefined, above?: readonly string[]) {
  const words = wordsIn(term);
  if (!narrow) return words.length ? searchRank(row.name, words) : -1;
  const called = searchRank(row.name, wordsIn(narrow.literal));
  const byWords = words.length ? searchRank(row.name, words) : 0;
  // With nothing named but days or a place, chats stay out: they are asked for by name.
  const fits = byWords >= 0 && (words.length > 0 || row.kind !== "thread" || Boolean(narrow.types)) && fitsNarrow(row, narrow, above);
  if (!fits) return called < 0 ? -1 : (words.length === 0 && !narrow.types ? 200 : 0) + called;
  return 100 + byWords + (called < 0 ? 0 : 200 + called);
}

function search(rows: ReadonlyMap<string, IndexRow>, request: Extract<IndexRequest, { kind: "search" }>) {
  const { term, narrow } = request;
  if (!narrow && !wordsIn(term).length) return [];
  const found: Array<{ row: IndexRow; rank: number }> = [];
  for (const row of rows.values()) {
    if (row.trashedAt !== undefined || (request.kinds && !request.kinds.includes(row.kind))) continue;
    // A kind put out of sight is shown once it is asked for by name.
    if (!passes(row, request) && !isTypeAsked(row, narrow)) continue;
    // Names are read first: the folders above a row are only walked for one that could answer.
    if (!narrow && searchRank(row.name, wordsIn(term)) < 0) continue;
    const path = withinScope(rows, row, request.scopeNodeId);
    if (!path) continue;
    const rank = answersSearch(row, term, narrow, path.map((node) => node.nodeId));
    if (rank < 0) continue;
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
