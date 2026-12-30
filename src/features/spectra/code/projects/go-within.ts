import { navigationHeld } from "../../hooks/navigation-hold";

/**
 * From one of Code's own views to another. The page is the same file for all
 * of them, so nothing is asked of the server: it is there at once, also while
 * something else keeps the connection busy, and without a network.
 */
export function goWithinCode(href: string) {
  if (navigationHeld(href) || new URL(href, window.location.href).href === window.location.href) return;
  window.history.pushState(null, "", href);
}
