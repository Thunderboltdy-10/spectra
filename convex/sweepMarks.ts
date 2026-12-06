import type { Doc } from "./_generated/dataModel";
import type { DatabaseReader, DatabaseWriter } from "./_generated/server";

/*
 * A watermark sweep reads only rows that changed since its last pass, through
 * an index on (state, updatedAt) or similar. Its row here says how far it got:
 * `through` is the upper bound of the last finished pass; a pass that stopped
 * at its page budget keeps its fixed `cutoff`, `step` and `cursor` so the next
 * run carries on with the same query (a cursor is only valid for the query
 * that made it, so the bounds must not move between pages).
 */

export type SweepMark = Pick<Doc<"sweepMarks">, "through" | "cutoff" | "step" | "cursor">;

export async function readSweepMark(db: DatabaseReader, key: string): Promise<SweepMark & { exists: boolean }> {
  const row = await db.query("sweepMarks").withIndex("by_key", (q) => q.eq("key", key)).unique();
  return row
    ? { exists: true, through: row.through, cutoff: row.cutoff, step: row.step, cursor: row.cursor }
    : { exists: false, through: 0 };
}

export async function writeSweepMark(db: DatabaseWriter, key: string, mark: SweepMark) {
  const row = await db.query("sweepMarks").withIndex("by_key", (q) => q.eq("key", key)).unique();
  const fields = { through: mark.through, cutoff: mark.cutoff, step: mark.step, cursor: mark.cursor, updatedAt: Date.now() };
  if (row) await db.patch(row._id, fields);
  else await db.insert("sweepMarks", { key, ...fields });
}

/**
 * A position in an index ordered by (…, time, _creationTime), kept as the
 * mark's cursor. Unlike a paginate cursor it survives across functions and
 * a function may read from several (Convex allows one `.paginate()` per call).
 */
export type IndexPosition = { at: number; ct: number };

export function positionCursor(row: { _creationTime: number }, at: number) {
  return `${at}:${row._creationTime}`;
}

export function parsePosition(cursor: string | undefined): IndexPosition | null {
  if (!cursor) return null;
  const [at, ct] = cursor.split(":").map(Number);
  return Number.isFinite(at) && Number.isFinite(ct) ? { at, ct } : null;
}

/**
 * Up to `n` rows after `position`: first the rows that share its time (by
 * `_creationTime`), then the rows after that time up to the pass's cutoff.
 * Rows of one mutation share a timestamp, so ties are common.
 */
export async function takeAfter<T>(
  position: IndexPosition | null,
  from: number,
  n: number,
  ties: (at: number, ct: number, n: number) => Promise<T[]>,
  after: (at: number, n: number) => Promise<T[]>,
): Promise<T[]> {
  const rows = position ? await ties(position.at, position.ct, n) : [];
  if (rows.length < n) rows.push(...(await after(position?.at ?? from, n - rows.length)));
  return rows;
}
