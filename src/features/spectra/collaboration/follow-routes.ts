/*
 * The pages Spectra AI can follow a person to, and the app surfaces its
 * choreography plays on: one list. Phase 1 generates it from the App Map.
 */
export const FOLLOW_ROUTES = [
  "library",
  "calendar",
  "settings",
  "workspace",
  "artifact",
  "devices",
  "agents",
  "school",
  "analytics",
  "profile",
] as const;

export type FollowRoute = (typeof FOLLOW_ROUTES)[number];

export function isFollowRoute(value: unknown): value is FollowRoute {
  return typeof value === "string" && (FOLLOW_ROUTES as readonly string[]).includes(value);
}
