import { readConvexError } from "../../../../shared/convex-error.mjs";

/**
 * A Sync now past its kind's cap for the hour (convex/manualSyncs.ts) says
 * so, and when it can go again; any other failure keeps the caller's words.
 */
export function syncNowFailure(error: unknown, fallback: string) {
  const message = error instanceof Error ? readConvexError(error).message || error.message : String(error ?? "");
  const capped = /MANUAL_SYNC_LIMIT:\s*([\s\S]+)$/.exec(message);
  return capped ? capped[1].trim() : fallback;
}
