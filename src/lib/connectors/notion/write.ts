import { commonOrder, ownPart, sameRegion, type Region } from "../regions";
import {
  OPAQUE_BLOCKS, blockBody, blockToRegion, cellsFor, dashless, newBlock, notionType, writable,
  type NotionTreeBlock, type ReadOptions,
} from "./lens";
import type { NotionBlock } from "./api";

/*
 * Reading a page as a tree and writing the difference back. Writes are by
 * block id: update one block's text, insert new blocks after the one they
 * follow, delete what Spectra removed. Notion can't move a block or change
 * its type, so either is a delete and a new block. Notion's own blocks
 * (child pages, synced blocks…) are never deleted or moved from here.
 */

type Api = {
  children: (blockId: string) => Promise<NotionBlock[]>;
  insert: (parentId: string, blocks: unknown[], afterId: string | null) => Promise<{ results: NotionBlock[] }>;
  update: (blockId: string, body: Record<string, unknown>) => Promise<unknown>;
  remove: (blockId: string) => Promise<unknown>;
};

const MAX_DEPTH = 6;

/** `top`: the page's own blocks, when they were already read. Nested ones are asked for together: the client spaces its calls. */
export async function readTree(api: Pick<Api, "children">, blockId: string, depth = 0, top?: NotionBlock[]): Promise<NotionTreeBlock[]> {
  const blocks = (top ?? await api.children(blockId)) as NotionTreeBlock[];
  await Promise.all(blocks.map(async (block) => {
    if (block.has_children && depth < MAX_DEPTH && !OPAQUE_BLOCKS.has(block.type))
      block.children = await readTree(api, block.id, depth + 1);
  }));
  return blocks;
}

export async function readRegions(api: Pick<Api, "children">, pageId: string, options: ReadOptions, top?: NotionBlock[]) {
  return (await readTree(api, pageId, 0, top)).map((block) => blockToRegion(block, options));
}

/** The Notion type a region read from Notion has. */
const currentType = (region: Region) =>
  region.type === "heading" && region.level === 4 ? "heading_4" : notionType(region);

const width = (region: Region) => Math.max(1, ...(region.rows ?? []).map((row) => row.cells.length));

const HOLDS_CHILDREN = new Set(["paragraph", "heading", "bulleted", "numbered", "todo", "quote", "callout"]);

/** A region Notion can create from scratch; its own files can't be uploaded back. */
const creatable = (region: Region) =>
  writable(region) && !(region.type === "image" && !/^https:\/\//.test(region.url ?? ""));

const hasProtectedChildren = (region: Region): boolean =>
  (region.children ?? []).some((child) => !creatable(child) || hasProtectedChildren(child));

function matches(target: Region, current: Region | undefined) {
  if (!current) return false;
  if (!writable(target) || !writable(current)) return target.type === current.type;
  const type = currentType(current);
  if (notionType(target, type) !== type) return false;
  return target.type !== "table" || width(target) === width(current);
}

export type WriteStats = { calls: number; ids: Map<string, string> };

async function writeRows(api: Api, table: Region, current: Region, stats: WriteStats) {
  const columns = width(current);
  const before = new Map((current.rows ?? []).map((row) => [row.id, row]));
  const wanted = new Set((table.rows ?? []).map((row) => row.id));
  let anchor: string | null = null;
  for (const row of table.rows ?? []) {
    const had = before.get(row.id);
    if (had) {
      if (JSON.stringify(had.cells) !== JSON.stringify(row.cells)) {
        await api.update(row.id, { table_row: { cells: cellsFor(row.cells, columns) } });
        stats.calls += 1;
      }
      anchor = row.id;
      continue;
    }
    const made = await api.insert(table.id, [{ object: "block", type: "table_row", table_row: { cells: cellsFor(row.cells, columns) } }],
      anchor);
    stats.calls += 1;
    const id = made.results[0] ? dashless(made.results[0].id) : undefined;
    if (id) {
      stats.ids.set(row.id, id);
      anchor = id;
    }
  }
  for (const row of current.rows ?? []) {
    if (wanted.has(row.id)) continue;
    await api.remove(row.id);
    stats.calls += 1;
  }
  if (table.header !== current.header) {
    await api.update(table.id, { table: { has_column_header: table.header === true } });
    stats.calls += 1;
  }
}

/** Makes `parentId`'s children go from `current` (what Notion has) to `target`. */
export async function writeChildren(api: Api, parentId: string, current: Region[], target: Region[], stats: WriteStats) {
  const before = new Map(current.map((region) => [region.id, region]));
  const targetIds = new Set(target.map((region) => region.id));
  const candidates = target.filter((region) => region.type !== "extension" && matches(region, before.get(region.id)));
  const candidateIds = new Set(candidates.map((region) => region.id));
  const keep = new Set(commonOrder(current.map((region) => region.id).filter((id) => candidateIds.has(id)), candidates.map((region) => region.id)));

  let anchor: string | null = null;
  let pending: Region[] = [];
  const flush = async () => {
    for (let at = 0; at < pending.length; at += 100) {
      const chunk = pending.slice(at, at + 100);
      const made = await api.insert(parentId, chunk.map(newBlock), anchor);
      stats.calls += 1;
      for (let index = 0; index < chunk.length; index += 1) {
        const block = made.results[index];
        if (!block) continue;
        const id = dashless(block.id);
        stats.ids.set(chunk[index]!.id, id);
        anchor = id;
        const children = chunk[index]!.children ?? [];
        if (children.length && HOLDS_CHILDREN.has(chunk[index]!.type)) await writeChildren(api, id, [], children, stats);
      }
      // A new table's rows came with it; their ids are only known by reading it.
      for (let index = 0; index < chunk.length; index += 1) {
        const block = made.results[index];
        if (block && chunk[index]!.type === "table") {
          const rows = await api.children(block.id);
          stats.calls += 1;
          (chunk[index]!.rows ?? []).forEach((row, rowIndex) => {
            if (rows[rowIndex]) stats.ids.set(row.id, dashless(rows[rowIndex]!.id));
          });
        }
      }
    }
    pending = [];
  };

  for (const region of target) {
    if (region.type === "extension") continue;
    if (keep.has(region.id)) {
      await flush();
      const had = before.get(region.id)!;
      if (writable(region) && !sameRegion(region, had)) {
        if (region.type === "table") await writeRows(api, region, had, stats);
        else if (ownPart(region) !== ownPart(had)) {
          await api.update(region.id, blockBody(region, currentType(had)));
          stats.calls += 1;
        }
        if (HOLDS_CHILDREN.has(region.type)) await writeChildren(api, region.id, had.children ?? [], region.children ?? [], stats);
      }
      anchor = region.id;
      continue;
    }
    const previous = before.get(region.id);
    if (previous && (!creatable(previous) || hasProtectedChildren(previous))) continue;
    if (creatable(region)) pending.push(region);
  }
  await flush();
  for (const region of current) {
    if (keep.has(region.id) || !writable(region) || hasProtectedChildren(region)) continue;
    // A move or type change retires the original only once the replacement exists.
    if (targetIds.has(region.id) && !stats.ids.has(region.id)) continue;
    await api.remove(region.id);
    stats.calls += 1;
  }
}
