/* The sizes of a kept talk (convex/spectraTalks.ts, harness/talk-store.ts). */

/** One piece, small enough that a page of them is read and deleted in one go. */
export const TALK_PIECE_BYTES = 120_000;
/** The most pieces of one chat, about 3 MB: past it nothing is kept and the next message starts from the thread's words. */
export const TALK_PIECES = 26;
/** Left alone this long, it goes. */
export const TALK_KEPT_MS = 30 * 24 * 60 * 60_000;
