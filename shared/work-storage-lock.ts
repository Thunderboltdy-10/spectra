/*
 * Where someone's artifacts are kept moves their whole library, so a switch
 * holds for a week before it can be switched again. The first choice ever
 * made sets no lock; changing how often backups run is not a switch.
 */

export const WORK_STORAGE_LOCK_DAYS = 7;
export const WORK_STORAGE_LOCK_MS = WORK_STORAGE_LOCK_DAYS * 24 * 60 * 60 * 1000;

/** Until when the choice can't change again, from when it last switched; null when it can. */
export function workStorageLockedUntil(changedAt: number | null | undefined, now = Date.now()) {
  return changedAt && changedAt + WORK_STORAGE_LOCK_MS > now ? changedAt + WORK_STORAGE_LOCK_MS : null;
}
