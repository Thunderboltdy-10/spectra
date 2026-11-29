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
import { getFollowedAiActorId, isFollowingAi } from "./follow-ai";
import { followHref } from "../app-map";

export { FOLLOW_ROUTES, isFollowRoute, type FollowRoute } from "./follow-routes";
import { isFollowRoute, type FollowRoute } from "./follow-routes";

export type NavigationShow = {
  actorId?: string;
  intent?: "explicit";
  route: FollowRoute;
  target?: string;
};

/** The page for a destination, from the App Map. A work item opens through work.open first. */
export function followRouteHref(route: FollowRoute, target?: string): string {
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

function currentHref() {
  return typeof window === "undefined" ? "" : `${window.location.pathname}${window.location.search}`;
}

/** Handle `navigation.show` for the whole app with the client router's push. */
export function startFollowNavigation(push: (href: string) => void): () => void {
  return spectraBus.handle("navigation.show", async (detail) => {
    if (!detail || !isFollowRoute(detail.route) || !navigationAllowed(detail)) return;
    for (const navigator of inPage) if (navigator(detail)) return;
    if (detail.route === "artifact" && detail.target) {
      // An open work surface (a panel or the studio) shows it in place.
      const listeners = await spectraBus.commandAsync("work.open", { workId: detail.target, surface: "panel" });
      if (listeners > 0) return;
    }
    const href = followRouteHref(detail.route, detail.target);
    if (href !== currentHref()) push(href);
  });
}
