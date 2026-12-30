import { expect, it } from "vitest";
import { wouldLoseChanges } from "./leave-guard";

const now = 100_000;
const state = { hasInflightRequests: true, timeOfOldestInflightRequest: new Date(now - 500), hasEverConnected: true, isWebSocketConnected: true };

it("asks before leaving only when a write could be lost", () => {
  expect(wouldLoseChanges({ ...state, hasInflightRequests: false, timeOfOldestInflightRequest: null }, now)).toBe(false);
  // Under way, and what a page writes as it opens.
  expect(wouldLoseChanges(state, now)).toBe(false);
  expect(wouldLoseChanges({ ...state, hasEverConnected: false, isWebSocketConnected: false }, now)).toBe(false);
  // The connection is gone, or it has taken too long.
  expect(wouldLoseChanges({ ...state, isWebSocketConnected: false }, now)).toBe(true);
  expect(wouldLoseChanges({ ...state, timeOfOldestInflightRequest: new Date(now - 6_000) }, now)).toBe(true);
});
