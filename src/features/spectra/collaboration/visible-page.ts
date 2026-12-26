/*
 * What of an editor's page can be seen: inside its scroller, and not under
 * anything pinned to it (a sticky header, a floating bar) or opened over it.
 * Someone else's caret is drawn only where the words themselves show.
 */

/** Slack for a caret on the page's very first or last line. */
const EDGE = 2;

function pinned(element: Element) {
  const { position } = getComputedStyle(element);
  return position === "sticky" || position === "fixed";
}

/** True when something other than the page's own content is on top at this point of the window. */
export function coveredAt(surface: HTMLElement, x: number, y: number): boolean {
  if (typeof document.elementFromPoint !== "function") return false;
  // A surface shown but not to be used (the landing's film) is inert: no point of it can be hit, so nothing covers it.
  if (surface.closest("[data-surface-shown]")) return false;
  const hit = document.elementFromPoint(x, y);
  if (!hit) return false;
  if (!surface.contains(hit)) return true;
  for (let at: Element | null = hit; at && at !== surface; at = at.parentElement) if (pinned(at)) return true;
  return false;
}

/** The page inside a studio, and whether a point of the window shows its content. */
export function visiblePage(studio: HTMLElement) {
  const surface = studio.querySelector<HTMLElement>("[data-spectra-surface]") ?? studio;
  const rect = surface.getBoundingClientRect();
  return {
    shows(x: number, y: number) {
      // Not laid out (a hidden tab): nothing to judge by.
      if (!rect.width || !rect.height) return true;
      if (x < rect.left - EDGE || x > rect.right + EDGE || y < rect.top - EDGE || y > rect.bottom + EDGE) return false;
      return !coveredAt(surface, x + 2, y + 2);
    },
  };
}
