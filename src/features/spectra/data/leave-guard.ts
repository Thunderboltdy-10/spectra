import type { ConnectionState } from "convex/browser";

/** A write on its way for longer than this is stuck, not just under way. */
const STUCK_MS = 4_000;

/**
 * Whether leaving now could lose something the person did. The data client's
 * own warning asks for any write under way, also the small ones a page makes by
 * itself as it opens, so a quick reload asked "Leave site?" for nothing.
 */
export function wouldLoseChanges(state: Pick<ConnectionState, "hasInflightRequests" | "timeOfOldestInflightRequest" | "hasEverConnected" | "isWebSocketConnected">, now: number) {
  if (!state.hasInflightRequests) return false;
  if (state.hasEverConnected && !state.isWebSocketConnected) return true;
  return state.timeOfOldestInflightRequest !== null && now - state.timeOfOldestInflightRequest.getTime() > STUCK_MS;
}

let gone = false;

/** On to another page for good, with nothing asked and nothing of this one left. */
export function leaveFor(url: string) {
  gone = true;
  window.location.assign(url);
}

export function guardLeaving(client: { connectionState(): ConnectionState }) {
  if (typeof window === "undefined") return;
  window.addEventListener("beforeunload", (event) => {
    if (!gone && wouldLoseChanges(client.connectionState(), Date.now())) event.preventDefault();
  });
}
