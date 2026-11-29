/*
 * Trash keeps everything deleted for 30 days, then the sweeper purges it
 * (01, "Trash"; docs/workspace/06-data.md). One number for the server's purge
 * and for the date each row says it will go.
 */

export const TRASH_KEEP_DAYS = 30;
export const TRASH_KEEP_MS = TRASH_KEEP_DAYS * 24 * 60 * 60 * 1000;

/** When something put in Trash at `trashedAt` is deleted for good. */
export function trashGoesAt(trashedAt: number): number {
  return trashedAt + TRASH_KEEP_MS;
}
