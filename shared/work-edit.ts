/*
 * What counts as changing a work. Opening one can still write to it: ids are
 * filled in, defaults are spelled out, a file becomes its Spectra form. None
 * of that is an edit, so none of it moves the work up a list or restarts its
 * "3 days ago".
 */

import { isDurableContentRef } from "./durable-content";

type Work = { title?: string; summary?: string; tags?: readonly string[]; content: unknown };

/** Names that identify or describe a part without saying anything in it. */
const BOOKKEEPING = new Set([
  "id", "blockId", "regionId", "nodeId", "localId",
  "schemaVersion", "version", "revision", "createdAt", "updatedAt", "sourceHash", "payloadHash", "sourceBinding",
]);

function said(value: unknown): unknown {
  if (Array.isArray(value)) {
    const kept = value.map(said).filter((item) => item !== undefined);
    return kept.length ? kept : undefined;
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([name]) => !BOOKKEEPING.has(name))
      .map(([name, item]) => [name, said(item)] as const)
      .filter((entry) => entry[1] !== undefined)
      .sort((left, right) => (left[0] < right[0] ? -1 : 1));
    return entries.length ? Object.fromEntries(entries) : undefined;
  }
  return value === null || value === undefined || value === "" || value === false ? undefined : value;
}

/** Whether the two say something different, and not only differently spelled. */
export function workEdited(before: Work, after: Work) {
  if ((before.title ?? "") !== (after.title ?? "")) return true;
  if (JSON.stringify(before.content) === JSON.stringify(after.content)) return false;
  // Kept outside the row: which of the two says what cannot be read here.
  if (isDurableContentRef(before.content) || isDurableContentRef(after.content)) return true;
  return JSON.stringify(said(before.content)) !== JSON.stringify(said(after.content));
}

/** The date of a write that is not an edit: the row still moves on for whoever compares it, the list does not. */
export const unedited = (updatedAt: number) => updatedAt + 1;

/** A thing whose own date isn't known: it stands after every dated one, and no date is shown for it. */
export const UNDATED = Date.UTC(2001, 0, 1);

/**
 * When something brought in was last edited: the file's own date, never the
 * moment it came in, so a big import doesn't bury what the person works on.
 */
export function sourceDate(modifiedAt: number | undefined, now: number) {
  return modifiedAt !== undefined && Number.isFinite(modifiedAt) && modifiedAt > UNDATED ? Math.min(Math.trunc(modifiedAt), now) : UNDATED;
}
