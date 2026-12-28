/*
 * Where Spectra AI can show the user something, and the one place that does
 * it. `navigation.show` comes from Follow (the followed actor moved to another
 * page) or from an explicit request (the user approved connecting this
 * computer). The handler lives in the app shell, so it works on every page and
 * moves with the client router, never a full reload. A page that can show a
 * destination in place (the workbench's workspace hub) registers an in-page
 * navigator and is asked first.
 */

import { spectraBus } from "../events";
import { getFollowedAiActorId, isFollowingAi, subscribeFollowAi } from "./follow-ai";
import { walkTo } from "../hand/play";
import { followHref } from "../app-map";
import { highlight } from "../highlight/highlight";
import { SETTING_ROWS } from "../settings/settings-sections";

export { FOLLOW_ROUTES, isFollowRoute, type FollowRoute } from "./follow-routes";
import { isFollowRoute, type FollowRoute } from "./follow-routes";

export type NavigationShow = {
  actorId?: string;
  intent?: "explicit";
  route: FollowRoute;
  target?: string;
  /** What to light once the page is there: a control, a section, an item, or the words on it (highlight/highlight.ts). */
  highlight?: string;
  /** The day to show, for the calendar. */
  at?: number;
};

/** The page for a destination, from the App Map. A work item opens through work.open first. */
export function followRouteHref(route: FollowRoute, target?: string, highlight?: string, at?: number): string {
  if (route === "calendar" && at) return `/calendar?at=${at}`;
  // A setting named by its words is on one of Settings' pages: that page opens.
  if (route === "settings" && !target && highlight) {
    const row = SETTING_ROWS.find((entry) => entry.label.toLowerCase() === highlight.trim().toLowerCase());
    if (row) return `/settings/${row.section}`;
  }
  return followHref(route, target);
}

/** Whether this request may move the user's view: explicit, or from the actor they follow. */
export function navigationAllowed(detail: Pick<NavigationShow, "actorId" | "intent">): boolean {
  if (detail.intent === "explicit") return true;
  if (!isFollowingAi()) return false;
  const followed = getFollowedAiActorId();
  if (!followed) return true;
  return detail.actorId === followed;
}

type InPageNavigator = (detail: NavigationShow) => boolean;
const inPage = new Set<InPageNavigator>();

/** A page that can show some destinations without changing route. Return true when it did. */
export function registerInPageNavigation(navigator: InPageNavigator): () => void {
  inPage.add(navigator);
  return () => {
    inPage.delete(navigator);
  };
}

/** Pages that stay as they are and show the target among other things; the rest open the target itself. */
const POINTS_AT_TARGET: ReadonlySet<string> = new Set(["library", "calendar", "school"]);

function currentHref() {
  return typeof window === "undefined" ? "" : `${window.location.pathname}${window.location.search}`;
}

/** Handle `navigation.show` for the whole app with the client router's push. */
export function startFollowNavigation(push: (href: string) => void): () => void {
  // A page Spectra was on its way to and that is still loading: once they take the page back, it does not open under them.
  let onTheWay: { from: string } | null = null;
  const stopTakingBack = subscribeFollowAi(() => {
    if (isFollowingAi() || !onTheWay) return;
    if (currentHref() === onTheWay.from) push(onTheWay.from);
    onTheWay = null;
  });
  const stopShowing = spectraBus.handle("navigation.show", async (detail) => {
    if (!detail || !isFollowRoute(detail.route) || !navigationAllowed(detail)) return;
    // Asked to be shown, it is pointed out too; the light waits for the page and what is on it.
    const point = () => {
      // While they watch, Spectra's cursor points at it.
      const place = detail.intent !== "explicit" ? undefined : detail.highlight ?? (detail.intent === "explicit" && POINTS_AT_TARGET.has(detail.route) ? detail.target : undefined);
      if (place) void highlight(place);
    };
    for (const navigator of inPage) if (navigator(detail)) return point();
    if (detail.route === "artifact" && detail.target) {
      // An open work surface (a panel or the studio) shows it in place.
      const listeners = await spectraBus.commandAsync("work.open", { workId: detail.target, surface: "panel" });
      if (listeners > 0) return;
    }
    const href = followRouteHref(detail.route, detail.target, detail.highlight, detail.at);
    if (href !== currentHref()) {
      // Someone watching sees it get there the way they would: by pressing the link.
      if (detail.actorId && isFollowingAi()) {
        await walkTo(detail.actorId, href);
        if (!navigationAllowed(detail)) return;
        onTheWay = { from: currentHref() };
      }
      push(href);
    }
    point();
  });
  return () => {
    stopTakingBack();
    stopShowing();
  };
}
