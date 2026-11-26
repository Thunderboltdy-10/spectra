/*
 * The tint on what Spectra changed (MOTION.md, "Afterwards") stays until it
 * has been seen, then fades. Shared by the editor's own decorations and by
 * every other surface.
 */

/** What Spectra wrote counts as seen after this long in view. */
export const SEEN_MS = 1500;
/** Without a way to tell what is in view, the tint simply fades after this long. */
export const UNSEEN_FALLBACK_MS = 4000;
/** However it is scrolled, a tint does not outlive this. */
export const UNSEEN_LONGEST_MS = 12_000;
/** Enough of a region is in view to have been seen: half of it, or of what the screen can show. */
export function seenEnough(entry: Pick<IntersectionObserverEntry, "isIntersecting" | "intersectionRatio" | "intersectionRect" | "rootBounds">) {
  if (!entry.isIntersecting) return false;
  return (entry.intersectionRatio ?? 1) >= 0.5 || (entry.intersectionRect?.height ?? 0) >= (entry.rootBounds?.height ?? window.innerHeight) * 0.4;
}
/** Where to look at how much is in view: small steps, so a tall region is judged by the screen. */
export const SEEN_THRESHOLDS = [0, 0.05, 0.1, 0.2, 0.3, 0.4, 0.5];
