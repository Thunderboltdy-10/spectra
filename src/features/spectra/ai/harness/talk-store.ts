import { gunzipSync, gzipSync } from "node:zlib";
import { lockBytes, talkOwner, unlockBytes } from "@/lib/master-key";
import { TALK_KEPT_MS, TALK_PIECE_BYTES, TALK_PIECES } from "../../../../../shared/talks";
import { traceEvent } from "./run-trace";
import type { Talk, TalkStep } from "./talk";

/*
 * Keeping a talk (talk.ts) from one message to the next. It is packed and
 * locked here, so Convex and the browser only ever have bytes. Each save adds
 * what is new; now and then the whole of it is written again as one.
 */

export type KeptPiece = { seq: number; part: number; parts: number; through: number; sealed: ArrayBuffer };
export type TalkShelf = {
  load: () => Promise<KeptPiece[]>;
  save: (after: number, pieces: ArrayBuffer[]) => Promise<{ kept: boolean }>;
};

/** What one save adds: the steps from `from` on, in place of whatever stood there. */
type Segment = Omit<Talk, "steps"> & { from: number; steps: TalkStep[] };

/** After this many saves the whole is written as one again. */
const SEGMENTS = 10;
const WRITTEN_ANEW_MS = TALK_KEPT_MS / 2;

const ownBuffer = (bytes: Uint8Array): ArrayBuffer => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

function pack(threadId: string, seq: number, segment: Segment): ArrayBuffer[] {
  const sealed = lockBytes(gzipSync(JSON.stringify(segment)), talkOwner(threadId, seq));
  const pieces: ArrayBuffer[] = [];
  for (let at = 0; at < sealed.length; at += TALK_PIECE_BYTES) pieces.push(ownBuffer(sealed.subarray(at, at + TALK_PIECE_BYTES)));
  return pieces;
}

/** The talk out of its pieces, or null when any is missing or can't be opened: then the next message starts from the thread's words. */
export function unpack(threadId: string, pieces: readonly KeptPiece[]): { talk: Talk; seq: number; count: number; pieces: number; first: number } | null {
  const count = Math.max(-1, ...pieces.map((piece) => piece.seq)) + 1;
  if (!count) return null;
  let talk: Talk | null = null;
  for (let seq = 0; seq < count; seq += 1) {
    const own = pieces.filter((piece) => piece.seq === seq).sort((a, b) => a.part - b.part);
    if (!own.length || own.length !== own[0]!.parts) return null;
    const opened = unlockBytes(Buffer.concat(own.map((piece) => Buffer.from(piece.sealed))), talkOwner(threadId, seq));
    if (!opened) return null;
    const { from, steps, ...rest } = JSON.parse(gunzipSync(opened).toString("utf8")) as Segment;
    const before: TalkStep[] = talk?.steps ?? [];
    if (from > before.length) return null;
    talk = { ...rest, steps: [...before.slice(0, from), ...steps] };
  }
  return talk && { talk, seq: count - 1, count, pieces: pieces.length, first: Math.min(...pieces.map((piece) => piece.through)) };
}

export type KeptTalk = {
  talk: Talk | null;
  save: (talk: Talk) => Promise<void>;
};

/** A thread's talk, opened, and the way to keep what the run adds to it. Never throws: a talk that can't be kept is only begun anew. */
export async function openTalk(threadId: string, shelf: TalkShelf): Promise<KeptTalk> {
  let kept: ReturnType<typeof unpack> = null;
  try {
    kept = unpack(threadId, await shelf.load());
  } catch (error) {
    traceEvent("talk.not_opened", { error: error instanceof Error ? error.name : "unknown" });
  }
  return {
    talk: kept?.talk ?? null,
    save: async (talk) => {
      try {
        const before = kept?.talk.steps ?? [];
        // The steps are the same objects as long as nothing was changed in them.
        let same = 0;
        while (same < before.length && same < talk.steps.length && before[same] === talk.steps[same]) same += 1;
        if (kept && same === talk.steps.length && same === before.length) return;
        const { steps, ...rest } = talk;
        const added = kept && kept.count < SEGMENTS && Date.now() - kept.first < WRITTEN_ANEW_MS ? pack(threadId, kept.count, { ...rest, from: same, steps: steps.slice(same) }) : null;
        const anew = !added || !kept || kept.pieces + added.length > TALK_PIECES;
        const pieces = anew ? pack(threadId, 0, { ...rest, from: 0, steps }) : added!;
        const after = anew ? -1 : kept!.seq;
        const saved = await shelf.save(after, pieces.length > TALK_PIECES ? [] : pieces);
        traceEvent("talk.saved", { steps: steps.length, added: steps.length - (anew ? 0 : same), pieces: pieces.length, kept: saved.kept });
        const now = Date.now();
        kept = saved.kept ? { talk, seq: after + 1, count: after + 2, pieces: (anew ? 0 : kept!.pieces) + pieces.length, first: anew ? now : kept!.first } : null;
      } catch (error) {
        traceEvent("talk.not_saved", { error: error instanceof Error ? error.message.slice(0, 200) : "unknown" });
      }
    },
  };
}
