/*
 * While Setup runs, the app goes only where its thread goes (08): this is
 * where it says so, and the router and the shell's links ask. One holder at a
 * time; null lets everything through.
 */

type Hold = { allows: (pathname: string, search: string) => boolean; refused?: () => void };

let hold: Hold | null = null;

export function holdNavigation(next: Hold): () => void {
  hold = next;
  return () => {
    if (hold === next) hold = null;
  };
}

/** Spectra for desktop (its older address too): a file, not a page to go to, so nothing leaves the screen. */
const isDownload = (pathname: string) => /^\/(desktop|bridge)\/download\//.test(pathname);

/** Says why a press did nothing, where it would have led away. */
export const refuseWhileHeld = () => hold?.refused?.();

/** True when this address may not be opened now. */
export function navigationHeld(href: string): boolean {
  if (!hold) return false;
  try {
    const to = new URL(href, window.location.href);
    if (to.origin !== window.location.origin || isDownload(to.pathname) || hold.allows(to.pathname, to.search)) return false;
  } catch {
    return false;
  }
  hold.refused?.();
  return true;
}
