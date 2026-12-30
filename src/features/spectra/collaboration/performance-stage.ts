import type { ArtifactLiveValue } from "./artifact-yjs-model";
import { valueAtPath } from "./artifact-live-preview";
import type { AiStreamBeat } from "./interaction-choreography";
import { beatsAtSpeed, type WorkSpeed } from "./work-speed";
import {
  awaitedBlock,
  beatPresence,
  performanceBeats,
  performanceOn,
  performanceIsStale,
  performancePlace,
  performanceSides,
  settlePresence,
  waitingStage,
  type AiPerformance,
  type PerformancePlace,
} from "./performance";
import { blocksOf, sameValue } from "./room-blocks";
import type { ArtifactLivePreviewPatch } from "./artifact-live-preview";
import type { DocumentStage } from "./types";
import type { InteractionState } from "./interaction-model";

/*
 * Plays AI performances on this screen.
 *
 * Each actor has one body, so its performances play one after another. A
 * performance that is already under way when it arrives (a slow socket, a
 * viewer who just opened the page) joins at the right beat instead of
 * starting late; one that ended a while ago is not replayed. Playback is
 * local, so it carries on after the AI's own connection has gone.
 */

const SETTLE_MS = 300;
const FAST_SETTLE_MS = 60;
/** How long the last frame may wait for the commit to reach this document. */
const COMMIT_WAIT_MS = 4_000;
/** How long the hand waits where a new paragraph goes for it to reach this document. A refused write is withdrawn, so it is only ever slow. */
const BLOCK_WAIT_MS = 20_000;
/** How often the hand looks whether the edit has reached this document. */
const COMMIT_POLL_MS = 60;
/** Out of sight and later than this, the hand skips to where it should be. */
const CATCH_UP_MS = 500;
/** The cursor and the page have this long to get to a place before the work there goes on without them. */
const ARRIVE_MS = 2_600;
const ARRIVE_POLL_MS = 32;
const SEEN_LIMIT = 400;
const stages = new Set<PerformanceStage>();

/** Local playback can outlive the server run that committed the edit. */
export function isRunPerforming(runId: string): boolean {
  return [...stages].some((stage) => stage.hasRun(runId));
}

type Playing = {
  performance: AiPerformance;
  beats: AiStreamBeat[];
  base: ArtifactLiveValue;
  /** Where its blocks are in this document; none for anything but a document. */
  place: PerformancePlace | null;
  index: number;
  timer?: ReturnType<typeof setTimeout>;
};

export class PerformanceStage {
  private readonly queues = new Map<string, AiPerformance[]>();
  private readonly playing = new Map<string, Playing>();
  /** Actor body records shown now, by the actor's client id. */
  private readonly records = new Map<string, Record<string, unknown>>();
  /** The client each run is shown as now: every edit of a run connects as a client of its own, and there is one body. */
  private readonly shownAs = new Map<string, string>();
  private readonly seen = new Set<string>();
  private readonly ends = new Map<string, number>();
  private destroyed = false;

  constructor(
    private readonly readLive: (performance: AiPerformance) => ArtifactLiveValue | null,
    private readonly onChange: () => void,
    private readonly now: () => number = () => Date.now(),
    private readonly speed: () => WorkSpeed = () => "slow",
    /** The run's cursor is still on its way: nothing happens where it is going yet. */
    private readonly arriving: (runId: string) => boolean = () => false,
  ) { stages.add(this); }

  hasRun(runId: string): boolean {
    return [...this.playing.values()].some(({ performance }) => performance.runId === runId) ||
      [...this.queues.values()].some((queue) => queue.some((performance) => performance.runId === runId));
  }

  /** Every performance an awareness entry lists; repeats are ignored. */
  ingest(performances: readonly AiPerformance[]) {
    if (this.destroyed) return;
    const arrived = new Set<string>();
    for (const performance of performances) {
      if (performance.withdrawn) {
        this.remember(performance.id);
        this.withdraw(performance);
        continue;
      }
      if (this.seen.has(performance.id)) continue;
      this.remember(performance.id);
      if (performanceIsStale(performance, this.now())) continue;
      const key = this.queueKey(performance);
      const queue = this.queues.get(key) ?? [];
      queue.push(performance);
      queue.sort((left, right) => (left.madeAt ?? left.startAt) - (right.madeAt ?? right.startAt));
      this.queues.set(key, queue);
      arrived.add(key);
    }
    // All of them are in line before the first begins.
    for (const key of arrived) {
      if (!this.playing.has(key)) this.next(key);
      else this.hold(key);
    }
  }

  /** The synthesized presence of every actor performing now. */
  presence(): ReadonlyMap<string, Record<string, unknown>> {
    return this.records;
  }

  isPerforming(clientId: string) {
    return this.records.has(clientId);
  }

  /** Whether this run is on screen as another client: its own connection would be a second body. */
  isShownAsAnother(runId: string, clientId: string) {
    const shown = this.shownAs.get(runId);
    return shown !== undefined && shown !== clientId && this.records.has(shown);
  }

  private put(key: string, clientId: string, record: Record<string, unknown>) {
    const shown = this.shownAs.get(key);
    if (shown !== undefined && shown !== clientId) this.records.delete(shown);
    this.shownAs.set(key, clientId);
    this.records.set(clientId, record);
  }

  /** The hand leaves the page. */
  private drop(key: string) {
    const shown = this.shownAs.get(key);
    this.shownAs.delete(key);
    return shown !== undefined && this.records.delete(shown);
  }

  /** The person changed the same work themselves: what is left of the show would cover it, so it is simply done. */
  finishNow() {
    let changed = false;
    for (const [key, { performance, timer }] of [...this.playing]) {
      if (performance.typeKey === "document") continue;
      clearTimeout(timer);
      this.queues.delete(key);
      this.playing.delete(key);
      changed = this.drop(key) || changed;
    }
    if (changed) this.onChange();
  }

  /** The page as it is before the edits still in line, under the one being played. */
  private hold(key: string) {
    const playing = this.playing.get(key);
    const queue = this.queues.get(key) ?? [];
    if (!playing?.beats.length || !queue.length) return;
    const { clientId } = playing.performance.actor;
    const record = this.records.get(clientId);
    if (!record) return;
    this.records.set(clientId, this.withWaiting(record, playing.performance, queue));
    this.onChange();
  }

  private withWaiting(record: Record<string, unknown>, playing: AiPerformance, queue: readonly AiPerformance[]) {
    const waiting = queue.filter((entry) => entry.artifactId === playing.artifactId);
    if (!waiting.length) return record;
    if (playing.typeKey === "document") {
      const live = this.readLive(playing);
      if (!live) return record;
      const stage = record.documentStage as DocumentStage | undefined;
      const said = new Set(stage?.blocks.map((block) => block.id));
      const inLine = waiting.flatMap((entry) => waitingStage(entry, live));
      // The first one in line to touch a block says how it reads until then.
      const blocks = inLine.filter((block) => !said.has(block.id) && Boolean(said.add(block.id)));
      if (!blocks.length && !inLine.length) return record;
      // The room may read as any of them leaves it already; those are Spectra's words too.
      const all = [...(stage?.blocks ?? []), ...blocks].map((block) => {
        if (block.state !== "writing") return block;
        const later = inLine.flatMap((entry) => (entry.id === block.id && entry.state === "writing" && entry.to !== undefined && entry.to !== block.to ? [entry.to] : []));
        return later.length ? { ...block, later } : block;
      });
      return { ...record, documentStage: { operationId: playing.operationId, ...stage, blocks: all } };
    }
    const before = [...waiting].reverse().flatMap((entry) => entry.before);
    const own = (record.previewPatches as ArtifactLivePreviewPatch[] | undefined) ?? [];
    const state = record.interactionState as InteractionState | undefined;
    return {
      ...record,
      previewPatches: [...before, ...own],
      ...(state?.speculation ? { interactionState: { ...state, speculation: { ...state.speculation, patches: [...before.map(({ path, value }) => ({ path, value })), ...state.speculation.patches] } } } : {}),
    };
  }

  destroy() {
    this.destroyed = true;
    stages.delete(this);
    for (const playing of this.playing.values()) clearTimeout(playing.timer);
    this.playing.clear();
    this.queues.clear();
    this.records.clear();
    this.shownAs.clear();
  }

  /** A refused write: drop it from the queue, or let go of it mid-gesture. */
  private withdraw(performance: AiPerformance) {
    const key = this.queueKey(performance);
    const queue = this.queues.get(key);
    if (queue) this.queues.set(key, queue.filter((entry) => entry.id !== performance.id));
    const playing = this.playing.get(key);
    if (playing?.performance.id !== performance.id) return;
    clearTimeout(playing.timer);
    this.release(key);
  }

  /** The hand leaves without a word and the next gesture, if any, begins. */
  private release(key: string) {
    if (!this.queues.get(key)?.length && this.drop(key)) this.onChange();
    this.playing.delete(key);
    this.next(key);
  }

  private queueKey(performance: AiPerformance) {
    return performance.runId;
  }

  private remember(id: string) {
    this.seen.add(id);
    if (this.seen.size <= SEEN_LIMIT) return;
    const oldest = this.seen.values().next().value;
    if (oldest !== undefined) this.seen.delete(oldest);
  }

  private next(key: string) {
    const queue = this.queues.get(key);
    const performance = queue?.shift();
    if (!performance) {
      this.queues.delete(key);
      this.playing.delete(key);
      // What was in line had nothing left to show.
      if (this.drop(key)) this.onChange();
      return;
    }
    // The hand waits for its previous gesture to finish. At the slow speed it also
    // waits for the moment the server gave; otherwise the work starts as it arrives.
    const speed = this.speed();
    const startAt = Math.max(speed === "slow" ? performance.startAt : this.now(), this.ends.get(key) ?? 0);
    const wait = startAt - this.now();
    const begin = () => {
      if (this.destroyed) return;
      if (performanceIsStale({ ...performance, startAt }, this.now())) return this.next(key);
      const live = this.readLive(performance);
      if (!live) return this.next(key);
      const placed = performanceOn(performance, live);
      if (!placed.after.length) return this.next(key);
      const { base } = performanceSides(performance, live);
      const paced = beatsAtSpeed(performanceBeats(performance, live), speed, performance.typeKey);
      // More in line: each goes by quicker, so the screen never trails the work for long.
      const inLine = speed === "fast" ? (this.queues.get(key)?.length ?? 0) : 0;
      const beats = inLine ? paced.map((beat) => ({ ...beat, delayMs: beat.delayMs * Math.max(0.5, 1 / (1 + inLine * 0.2)) })) : paced;
      if (!beats.length) return this.next(key);
      const playing: Playing = { performance: placed, beats, base, place: performancePlace(performance, live), index: 0 };
      this.playing.set(key, playing);
      // Joining late: skip the beats whose time has passed.
      let elapsed = this.now() - startAt;
      while (playing.index < beats.length - 1 && elapsed >= beats[playing.index + 1]!.delayMs) {
        elapsed -= beats[playing.index + 1]!.delayMs;
        playing.index += 1;
      }
      this.show(key, playing);
    };
    // Reserve the slot now so a second performance queues behind this one.
    this.playing.set(key, { performance, beats: [], base: {} as ArtifactLiveValue, place: null, index: 0 });
    if (wait > 8) {
      const holder = this.playing.get(key)!;
      holder.timer = setTimeout(begin, wait);
    } else begin();
  }

  private record(key: string, { performance, beats, index, base, place }: Playing) {
    this.put(key, performance.actor.clientId, this.withWaiting(beatPresence(performance, beats, index, base, place), performance, this.queues.get(key) ?? []));
  }

  private show(key: string, playing: Playing) {
    const { beats } = playing;
    this.locate(playing);
    this.record(key, playing);
    this.onChange();
    const following = beats[playing.index + 1];
    if (following) {
      if (awaitedBlock(following, playing.place)) return this.awaitBlock(key, playing, following, this.now());
      const since = this.now();
      const due = since + Math.max(0, following.delayMs);
      const go = () => {
        if (this.destroyed) return;
        if (this.now() - since < ARRIVE_MS && this.arriving(playing.performance.runId)) {
          playing.timer = setTimeout(go, ARRIVE_POLL_MS);
          return;
        }
        playing.index += 1;
        // In a tab nobody is looking at timers slow down: what is already past is not played out.
        // In one they are, a page that draws slowly is not made up for: skipped words would come in a burst.
        let late = typeof document !== "undefined" && document.visibilityState === "hidden" ? this.now() - due : 0;
        while (late > CATCH_UP_MS && playing.index < beats.length - 1) {
          const next = beats[playing.index + 1]!;
          if (awaitedBlock(next, playing.place)) break;
          playing.index += 1;
          late -= Math.max(0, next.delayMs);
        }
        this.show(key, playing);
      };
      playing.timer = setTimeout(go, Math.max(0, following.delayMs));
      return;
    }
    this.finish(key, playing, this.now());
  }

  /**
   * The document came in from the room anew. A Word file names its paragraphs
   * itself once it is saved, so what is being written may go by other names
   * now: they are looked up again, or the page would show it all at once.
   */
  roomChanged() {
    let changed = false;
    for (const [key, playing] of this.playing) {
      if (!playing.beats.length || !playing.place?.edit.added.size) continue;
      const names = [...playing.place.names.values()].join();
      this.locate(playing, true);
      if ([...playing.place.names.values()].join() === names) continue;
      this.record(key, playing);
      changed = true;
    }
    if (changed) this.onChange();
  }

  /** Names of new blocks are looked up until the room has every one of them. */
  private locate(playing: Playing, again = false) {
    const { place, performance } = playing;
    if (!place || (!again && place.names.size >= place.edit.added.size)) return;
    const live = this.readLive(performance);
    if (live) playing.place = performancePlace(performance, live, place.edit);
  }

  /** A new paragraph is written once it is in the document: the hand waits at its place. */
  private awaitBlock(key: string, playing: Playing, following: AiStreamBeat, since: number) {
    playing.timer = setTimeout(() => {
      if (this.destroyed) return;
      this.locate(playing);
      if (awaitedBlock(following, playing.place)) {
        if (this.now() - since < BLOCK_WAIT_MS) return this.awaitBlock(key, playing, following, since);
        return this.release(key);
      }
      playing.index += 1;
      this.show(key, playing);
    }, COMMIT_POLL_MS);
  }

  /** Hold the last frame until the commit is here, then settle on the control. */
  private finish(key: string, playing: Playing, since: number) {
    const { performance, beats } = playing;
    const live = this.readLive(performance);
    const landed = live !== null && hasLanded(performance, playing.place, live);
    if (!landed && this.now() - since < COMMIT_WAIT_MS) {
      playing.timer = setTimeout(() => this.finish(key, playing, since), COMMIT_POLL_MS);
      return;
    }
    // The commit never came: nothing was done, so the hand does not say "Done".
    if (!landed) return this.release(key);
    // More to do here: the hand goes straight on to it.
    if (this.speed() !== "slow" && this.queues.get(key)?.some((entry) => entry.artifactId === performance.artifactId)) {
      this.ends.set(key, this.now());
      this.playing.delete(key);
      return this.next(key);
    }
    this.put(key, performance.actor.clientId, settlePresence(performance, beats, playing.place));
    this.onChange();
    const settle = this.speed() === "fast" ? FAST_SETTLE_MS : SETTLE_MS;
    this.ends.set(key, this.now() + settle);
    playing.timer = setTimeout(() => {
      if (this.destroyed) return;
      const waiting = this.queues.get(key)?.length ?? 0;
      if (!waiting) {
        this.drop(key);
        this.onChange();
      }
      this.playing.delete(key);
      this.next(key);
    }, settle);
  }
}

/** A list's items may be saved on lines of their own or run together. */
const unlined = (text: string) => text.replace(/\n/g, "");

const BLOCKS_PATH = /^\/content\/blocks(?:\/|$)/;

/**
 * Whether the room has the edit. A document is asked block by block: other
 * people may be writing in it too, and a Word file names a new paragraph itself.
 */
function hasLanded(sent: AiPerformance, place: PerformancePlace | null, live: ArtifactLiveValue): boolean {
  const performance = performanceOn(sent, live);
  const patches = place ? performance.after.filter((patch) => !BLOCKS_PATH.test(patch.path)) : performance.after;
  if (!place) {
    // Something later may already have gone over it: then it is no longer as it was before, and there is nothing left to wait for.
    const was = new Map(performance.before.map((patch) => [patch.path, patch.value]));
    return patches.every((patch) => {
      const now = valueAtPath(live, patch.path);
      return holds(now, patch.value) || (was.has(patch.path) && !sameValue(now, was.get(patch.path)));
    });
  }
  if (!patches.every((patch) => holds(valueAtPath(live, patch.path), patch.value))) return false;
  const { edit } = place;
  const { names } = performancePlace(performance, live, edit)!;
  const room = new Map(blocksOf(live).map((block) => [block.id, block]));
  if ([...edit.removed].some((id) => room.has(id))) return false;
  if ([...edit.added.keys()].some((id) => !names.has(id))) return false;
  return [...edit.changed].every(([id, { before, after }]) => {
    const now = room.get(id);
    // Gone since, by someone else's hand: there is nothing left to wait for.
    if (!now) return true;
    if (before.text !== after.text) return unlined(now.text) === unlined(after.text);
    return [...new Set([...Object.keys(before.record), ...Object.keys(after.record)])]
      .some((field) => !sameValue(before.record[field], after.record[field]) && !sameValue(now.record[field], before.record[field]));
  });
}

/**
 * Whether the committed value carries what the edit wrote. The file may add
 * what it always holds (a cell's default format), so extra fields still count.
 */
function holds(live: unknown, wanted: unknown): boolean {
  if (Array.isArray(wanted))
    return Array.isArray(live) && live.length === wanted.length && wanted.every((item, index) => holds(live[index], item));
  if (wanted && typeof wanted === "object")
    return (
      Boolean(live) &&
      typeof live === "object" &&
      !Array.isArray(live) &&
      Object.entries(wanted).every(([key, value]) => holds((live as Record<string, unknown>)[key], value))
    );
  return Object.is(live, wanted);
}
