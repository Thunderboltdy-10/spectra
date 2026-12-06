import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalAction, internalMutation, internalQuery } from "./functions";
import { platformStopped } from "./platformControls";
import { deleteStorageIfNoOtherBinding } from "./durableStorageBindings";
import { MOVER_BYTES_PER_RUN, MOVER_FILES_PER_RUN, blobStoreConfig, dropConvexCopy, forgetBlob, keepConvexCopies } from "./blobStore";
import { normalizeSha256 } from "../shared/intake-integrity";
import { BLOB_MAX_BYTES, BLOB_UPLOAD_TTL_MS, blobAddress, readBlobReceipt } from "../shared/blob-signing";

/*
 * The mover for bytes that are not payloads (docs/workspace/06-data.md,
 * "Bytes go to R2"): document images, collaboration snapshots, chat
 * attachments and desktop backups made before they went to R2. New bytes
 * for these go to R2 when they arrive; this only copies the old ones.
 *
 * Nothing runs it on a schedule. It is a one-off job (docs/RUNBOOK.md): call
 * `move` for each table with cursor null, then with the cursor it returns,
 * until it answers `done`. One call has the same budget as blobMover.move. A row
 * takes its R2 key only when the Worker's receipt matches the Convex file
 * byte for byte; while BLOB_KEEP_CONVEX_COPIES=1 the row keeps its
 * `storageId` beside the key (reads take the key first), and
 * blobMover.dropConvexCopies lets those files go once checkMoved is clean.
 */

export const MOVED_TABLES = ["artifactAssets", "collaborationDurablePayloads", "spectraRunAttachments", "deviceBackups"] as const;
export type MovedTable = (typeof MOVED_TABLES)[number];
export const vMovedTable = v.union(
  v.literal("artifactAssets"),
  v.literal("collaborationDurablePayloads"),
  v.literal("spectraRunAttachments"),
  v.literal("deviceBackups"),
);

const PAGE = 50;

type Row = Doc<MovedTable>;
type Due = { id: string; storageId: Id<"_storage">; prefix: string; mediaType: string };

/** Where a row's bytes go in R2, if it holds Convex bytes that should move. */
function dueRow(table: MovedTable, row: Row): Due | null {
  if (!row.storageId || row.blobKey) return null;
  const storageId = row.storageId;
  switch (table) {
    case "artifactAssets": {
      const asset = row as Doc<"artifactAssets">;
      return asset.status === "active" ? { id: asset._id, storageId, prefix: `a/${asset._id}`, mediaType: asset.mediaType } : null;
    }
    case "collaborationDurablePayloads": {
      const payload = row as Doc<"collaborationDurablePayloads">;
      return payload.status === "active" ? { id: payload._id, storageId, prefix: `c/${payload.artifactId}`, mediaType: payload.mediaType } : null;
    }
    case "spectraRunAttachments": {
      const attachment = row as Doc<"spectraRunAttachments">;
      const live = attachment.status === "active" || attachment.status === undefined;
      return live ? { id: attachment._id, storageId, prefix: `r/${attachment._id}`, mediaType: attachment.mimeType } : null;
    }
    case "deviceBackups": {
      const backup = row as Doc<"deviceBackups">;
      return { id: backup._id, storageId, prefix: `d/${backup.accountId}`, mediaType: "application/json" };
    }
  }
}

function page(ctx: { db: QueryCtx["db"] }, table: MovedTable, cursor: string | null) {
  return (ctx.db.query(table) as ReturnType<QueryCtx["db"]["query"]>).paginate({ cursor, numItems: PAGE }) as Promise<{
    page: Row[];
    isDone: boolean;
    continueCursor: string;
  }>;
}

/** One page of a table: the rows whose bytes are still only in Convex. */
export const duePage = internalQuery({
  args: { table: vMovedTable, cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { table, cursor }) => {
    if (await platformStopped(ctx, "background")) return { rows: [] as Due[], cursor, stopped: true };
    const result = await page(ctx, table, cursor);
    const rows: Due[] = [];
    for (const row of result.page) {
      const due = dueRow(table, row);
      if (!due) continue;
      const file = await ctx.db.system.get(due.storageId);
      if (file && file.size <= BLOB_MAX_BYTES) rows.push(due);
    }
    return { rows, cursor: result.isDone ? null : result.continueCursor, stopped: false };
  },
});

/** The row takes its R2 key when R2 holds exactly its Convex file. */
export const adoptRow = internalMutation({
  args: { table: vMovedTable, id: v.string(), storageId: v.id("_storage"), receipt: v.string() },
  handler: async (ctx, { table, id, storageId, receipt: token }) => {
    const config = blobStoreConfig();
    const receipt = config ? await readBlobReceipt(config.secret, token) : null;
    if (!receipt) return "refused" as const;
    const rowId = ctx.db.normalizeId(table, id);
    const row = rowId ? ((await ctx.db.get(rowId)) as Row | null) : null;
    const due = row ? dueRow(table, row) : null;
    const file = await ctx.db.system.get(storageId);
    if (!due || due.storageId !== storageId || !receipt.key.startsWith(`${due.prefix}/`) || !file) {
      // The row changed while its bytes were copied; the copy is not needed.
      await forgetBlob(ctx, receipt.key);
      return "changed" as const;
    }
    if (receipt.bytes !== file.size || receipt.sha256 !== normalizeSha256(file.sha256)) {
      await forgetBlob(ctx, receipt.key);
      return "refused" as const;
    }
    if (keepConvexCopies()) {
      await ctx.db.patch(rowId!, { blobKey: receipt.key } as Partial<Row>);
      return "moved" as const;
    }
    await ctx.db.patch(rowId!, { blobKey: receipt.key, storageId: undefined } as Partial<Row>);
    await releaseConvexFile(ctx, table, id, storageId);
    return "moved" as const;
  },
});

/** The Convex file goes once no row of any table still holds it. */
async function releaseConvexFile(ctx: MutationCtx, table: MovedTable, id: string, storageId: Id<"_storage">) {
  if (table === "deviceBackups") return dropConvexCopy(ctx, storageId);
  await deleteStorageIfNoOtherBinding(ctx, storageId, { table, id });
}

/**
 * Copies one page of a table's old bytes to R2, within one run's budget.
 * Returns the cursor to call again with until `done`: the same one when the
 * budget ran out part way (rows already moved are skipped), the next page's
 * otherwise. Rows that could not move are listed, not retried.
 */
export const move = internalAction({
  args: { table: vMovedTable, cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { table, cursor }) => {
    const config = blobStoreConfig();
    if (!config) throw new Error("BLOB_STORE_NOT_CONFIGURED");
    const due: { rows: Due[]; cursor: string | null; stopped: boolean } = await ctx.runQuery(internal.blobMoverTables.duePage, { table, cursor });
    if (due.stopped) return { moved: 0, bytes: 0, skipped: [], cursor, done: false };
    let moved = 0;
    let bytes = 0;
    const skipped: Array<{ id: string; problem: string }> = [];
    for (const row of due.rows) {
      const blob = await ctx.storage.get(row.storageId);
      if (!blob) {
        skipped.push({ id: row.id, problem: "Convex file missing" });
        continue;
      }
      // Out of budget: the rest of this page waits for the next call.
      if (moved >= MOVER_FILES_PER_RUN || (moved > 0 && bytes + blob.size > MOVER_BYTES_PER_RUN)) return { moved, bytes, skipped, cursor, done: false };
      const key = `${row.prefix}/${crypto.randomUUID()}`;
      const address = await blobAddress(config.origin, config.secret, "PUT", key, Date.now() + BLOB_UPLOAD_TTL_MS);
      const response = await fetch(address, { method: "PUT", headers: { "Content-Type": blob.type || row.mediaType }, body: blob }).catch(() => null);
      const sent = response?.ok ? ((await response.json().catch(() => null)) as { receipt?: string } | null) : null;
      // A failed copy leaves the row as it was; calling again with the same cursor tries it again.
      if (!sent?.receipt) return { moved, bytes, skipped, cursor, done: false, failed: `R2 answered ${response?.status ?? "nothing"}` };
      const outcome = await ctx.runMutation(internal.blobMoverTables.adoptRow, { table, id: row.id, storageId: row.storageId, receipt: sent.receipt });
      if (outcome === "moved") {
        moved += 1;
        bytes += blob.size;
      } else skipped.push({ id: row.id, problem: outcome === "refused" ? "R2 receipt did not match the Convex file" : "row changed while copied" });
    }
    if (moved) console.info("blob-mover", { table, moved, bytes });
    return { moved, bytes, skipped, cursor: due.cursor, done: due.cursor === null };
  },
});

/** One page of moved rows whose Convex file is still kept beside the key, with that file's size. */
export async function keptRows(ctx: { db: QueryCtx["db"] }, table: MovedTable, cursor: string | null) {
  const result = await page(ctx, table, cursor);
  const rows: Array<{ id: string; key: string; bytes: number | null }> = [];
  for (const row of result.page) {
    if (!row.blobKey || !row.storageId) continue;
    const copy = await ctx.db.system.get(row.storageId);
    rows.push({ id: row._id, key: row.blobKey, bytes: copy ? copy.size : null });
  }
  return { rows, cursor: result.isDone ? null : result.continueCursor };
}

/** Lets one page of kept Convex files go: the rows keep only their R2 key. */
export async function dropKeptFiles(ctx: MutationCtx, table: MovedTable, cursor: string | null) {
  const result = await page(ctx, table, cursor);
  let dropped = 0;
  for (const row of result.page) {
    if (!row.blobKey || !row.storageId) continue;
    await ctx.db.patch(row._id, { storageId: undefined } as Partial<Row>);
    await releaseConvexFile(ctx, table, row._id, row.storageId);
    dropped += 1;
  }
  return { dropped, cursor: result.isDone ? null : result.continueCursor };
}
