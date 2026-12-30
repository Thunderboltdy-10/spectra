/*
 * What of an editor's page can be seen: not under
 * anything pinned to it (a sticky header, a floating bar) or opened over it.
 * Someone else's caret is drawn only where the words themselves show.
 */

function pinned(element: Element) {
  const { position } = getComputedStyle(element);
  return position === "sticky" || position === "fixed";
}

/** True when something other than the page's own content is on top at this point of the window. */
export function coveredAt(surface: HTMLElement, x: number, y: number): boolean {
  if (typeof document.elementFromPoint !== "function") return false;
  // A page that only shows a studio (inert, so nothing in it can be hit) says it is in view.
  if (surface.closest("[data-surface-shown]")) return false;
  const hit = document.elementFromPoint(x, y);
  if (!hit) return false;
  if (!surface.contains(hit)) return true;
  for (let at: Element | null = hit; at && at !== surface; at = at.parentElement) if (pinned(at)) return true;
  return false;
}
