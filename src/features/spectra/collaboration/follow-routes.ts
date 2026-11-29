import { FOLLOW_KEYS } from "../app-map";

/*
 * The pages Spectra AI can follow a person to, and the app surfaces its
 * choreography plays on: generated from the App Map (07).
 */
export const FOLLOW_ROUTES = FOLLOW_KEYS as readonly [string, ...string[]];

export type FollowRoute = string;

export function isFollowRoute(value: unknown): value is FollowRoute {
  return typeof value === "string" && FOLLOW_KEYS.includes(value);
}
