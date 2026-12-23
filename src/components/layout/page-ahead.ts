import type { FocusEvent, PointerEvent } from "react";

/*
 * The app's pages are plain files on the CDN, so the one a pointer or the
 * keyboard reaches is fetched then, with its code, and is there by the click.
 * Pages of one work or one agent are left out: a pointer crossing a shelf of
 * cards would fetch them all.
 */
const PAGES = new Set([
  "/home", "/library", "/calendar", "/calendar/tasks", "/mail", "/agents", "/school",
  "/connections", "/connections/computers", "/connections/activity", "/connections/settings",
  "/profile", "/profile/activity", "/profile/account", "/settings",
]);
/** How long Next keeps a page it fetched ahead. */
const KEPT_MS = 4 * 60_000;
const fetched = new Map<string, number>();

export function pageAhead(prefetch: (path: string) => void) {
  return (event: PointerEvent<HTMLElement> | FocusEvent<HTMLElement>) => {
    const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
    if (!link || link.origin !== window.location.origin || !PAGES.has(link.pathname) || link.pathname === window.location.pathname) return;
    if (Date.now() - (fetched.get(link.pathname) ?? -Infinity) < KEPT_MS) return;
    fetched.set(link.pathname, Date.now());
    prefetch(link.pathname);
  };
}
