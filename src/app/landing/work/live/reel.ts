import type { AiStreamBeat } from "@/features/spectra/collaboration/interaction-choreography";
import type { ActorIdentity, InteractionState } from "@/features/spectra/collaboration/interaction-model";
import { beatPresence, settlePresence } from "@/features/spectra/collaboration/performance";
import type { SpectraArtifact } from "@/features/spectra/data/api";
import { planPerformance } from "../../kit/perform";

/*
 * An edit planned by the app's own choreography, held as a reel: every frame
 * of it with the moment it starts, so scrolling can stop on any of them and
 * run them either way. Several people's reels of one work play over each
 * other, each changing only what is theirs.
 */

type Row = { id: string; style?: unknown };
type Rows = Row[];
export type Edit = { from: unknown; to: unknown; actor: ActorIdentity; seed: string };
type Frame = { at: number; content: unknown; state: InteractionState | null };
export type Reel = { from: unknown; frames: Frame[]; ms: number };

/** Nothing to watch while these are filled in, and half of one (a colour, a formula) is not yet anything. */
const UNSEEN = /\/(?:style|format|shape|type|kind|pageId|layerId|id|zIndex|from|to|fromAnchor|toAnchor|semanticLabel|sourceRange|position|provenance)(?:\/|$)/;
const PART = /\/formula$/;
/** A line between two things is drawn in one go: each gets a moment of its own. */
const LINE = 320;
const linesIn = (content: unknown) => (content as { edges?: unknown[] }).edges?.length ?? 0;
/** A pause longer than this would be scrolling with nothing to see. */
const LONGEST = 240;

/** A thing on a board has its colours from the start: half of a colour is black. */
function dressed(content: unknown, to: unknown) {
  const { nodes } = content as { nodes?: Row[] };
  if (!nodes) return content;
  const looks = new Map((to as { nodes: Row[] }).nodes.map((node) => [node.id, node.style]));
  return { ...(content as object), nodes: nodes.map((node) => (looks.has(node.id) ? { ...node, style: looks.get(node.id) } : node)) };
}

export function reelOf(work: SpectraArtifact, edit: Edit): Reel {
  const { base, beats, performance } = planPerformance(work, edit.from, edit.to, edit.actor, edit.seed);
  const on = (state: unknown): InteractionState => {
    const frame = state as InteractionState;
    return { ...frame, target: frame.target ? { ...frame.target, artifactId: work._id } : frame.target };
  };
  const frames: Frame[] = [{ at: 0, content: edit.from, state: null }];
  let at = 0;
  let lines = linesIn(edit.from);
  beats.forEach((beat: AiStreamBeat, index) => {
    const path = beat.focusPath ?? "";
    if (UNSEEN.test(path) || (PART.test(path) && beats[index + 1]?.focusPath === path)) return;
    at += Math.min(LONGEST, Math.max(0, beat.delayMs));
    if (linesIn(beat.value.content) > lines) at += LINE;
    lines = linesIn(beat.value.content);
    frames.push({ at, content: dressed(beat.value.content, edit.to), state: on(beatPresence(performance, beats, index, base).interactionState) });
  });
  at += 80;
  frames.push({ at, content: edit.to, state: on(settlePresence(performance, beats).interactionState) });
  return { from: edit.from, frames, ms: at };
}

/** The frame a reel is on at `k` of its length. */
export function frameAt(reel: Reel, k: number) {
  if (k <= 0) return 0;
  const ms = Math.min(1, k) * reel.ms;
  let low = 0;
  let high = reel.frames.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (reel.frames[middle]!.at <= ms) low = middle;
    else high = middle - 1;
  }
  return low;
}

type Lists = Record<string, unknown>;
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** What one person changed in `mine` since `from`, laid over what the others have made of it. */
export function over(whole: unknown, from: unknown, mine: unknown, lists: readonly string[]): unknown {
  if (same(from, mine)) return whole;
  const out = { ...(whole as Lists) };
  for (const list of lists) {
    const before = new Map(((from as Lists)[list] as Rows).map((row) => [row.id, row]));
    const rows = [...(out[list] as Rows)];
    for (const row of (mine as Lists)[list] as Rows) {
      if (same(before.get(row.id), row)) continue;
      const at = rows.findIndex((each) => each.id === row.id);
      if (at < 0) rows.push(row);
      else rows[at] = row;
    }
    out[list] = rows;
  }
  return out;
}
