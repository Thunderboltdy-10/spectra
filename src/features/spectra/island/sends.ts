/*
 * How often someone wrote from the island on this device, for its one tip
 * (app-map/guide.ts, `tip.island`): by the third time they know the field, and
 * not yet that its icon is a menu.
 */
const KEY = "spectra.island.sends.v1";
export const TIP_AFTER = 3;

export function islandSends() {
  try {
    return Number(window.localStorage.getItem(KEY)) || 0;
  } catch {
    return 0;
  }
}

/** Counts only as far as the tip needs. */
export function countIslandSend() {
  const next = Math.min(TIP_AFTER, islandSends() + 1);
  try {
    window.localStorage.setItem(KEY, String(next));
  } catch {
    // Not kept on this device: the tip waits for one that keeps it.
  }
  return next;
}
