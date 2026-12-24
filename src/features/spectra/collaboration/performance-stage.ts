import type { ArtifactLiveValue } from "./artifact-yjs-model";
import { valueAtPath } from "./artifact-live-preview";
import type { AiStreamBeat } from "./interaction-choreography";
import { beatsAtSpeed, type WorkSpeed } from "./work-speed";
import {
  awaitedBlock,
  beatPresence,
  performanceBeats,
  performanceIsStale,
  performancePlace,
  performanceSides,
  settlePresence,
  type AiPerformance,
  type PerformancePlace,
} from "./performance";
import { blocksOf, sameValue } from "./room-blocks";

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
/** How often the hand looks whether the edit has reached this document. */
const COMMIT_POLL_MS = 60;
/** Later than this, the hand skips to where it should be. */
const CATCH_UP_MS = 500;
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
  private readonly seen = new Set<string>();
  private readonly ends = new Map<string, number>();
  private destroyed = false;

  constructor(
    private readonly readLive: (performance: AiPerformance) => ArtifactLiveValue | null,
    private readonly onChange: () => void,
    private readonly now: () => number = () => Date.now(),
    private readonly speed: () => WorkSpeed = () => "slow",
  ) { stages.add(this); }

  hasRun(runId: string): boolean {
    return [...this.playing.values()].some(({ performance }) => performance.runId === runId) ||
      [...this.queues.values()].some((queue) => queue.some((performance) => performance.runId === runId));
  }

  /** Every performance an awareness entry lists; repeats are ignored. */
  ingest(performances: readonly AiPerformance[]) {
    if (this.destroyed) return;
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
      queue.sort((left, right) => left.startAt - right.startAt);
      this.queues.set(key, queue);
      if (!this.playing.has(key)) this.next(key);
    }
  }

  /** The synthesized presence of every actor performing now. */
  presence(): ReadonlyMap<string, Record<string, unknown>> {
    return this.records;
  }

  isPerforming(clientId: string) {
    return this.records.has(clientId);
  }

  destroy() {
    this.destroyed = true;
    stages.delete(this);
    for (const playing of this.playing.values()) clearTimeout(playing.timer);
    this.playing.clear();
    this.queues.clear();
    this.records.clear();
  }

  /** A refused write: drop it from the queue, or let go of it mid-gesture. */
  private withdraw(performance: AiPerformance) {
    const key = this.queueKey(performance);
    const queue = this.queues.get(key);
    if (queue) this.queues.set(key, queue.filter((entry) => entry.id !== performance.id));
    const playing = this.playing.get(key);
    if (playing?.performance.id !== performance.id) return;
    clearTimeout(playing.timer);
    this.release(key, performance);
  }

  /** The hand leaves without a word and the next gesture, if any, begins. */
  private release(key: string, performance: AiPerformance) {
    if (!this.queues.get(key)?.length && this.records.delete(performance.actor.clientId)) this.onChange();
    this.playing.delete(key);
    this.next(key);
  }

  private queueKey(performance: AiPerformance) {
    return `${performance.runId}:${performance.actor.clientId}`;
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
      const { base } = performanceSides(performance, live);
      const beats = beatsAtSpeed(performanceBeats(performance, live), speed, performance.typeKey);
      if (!beats.length) return this.next(key);
      const playing: Playing = { performance, beats, base, place: performancePlace(performance, live), index: 0 };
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

  private show(key: string, playing: Playing) {
    const { performance, beats } = playing;
    this.locate(playing);
    this.records.set(performance.actor.clientId, beatPresence(performance, beats, playing.index, playing.base, playing.place));
    this.onChange();
    const following = beats[playing.index + 1];
    if (following) {
      if (awaitedBlock(following, playing.place)) return this.awaitBlock(key, playing, following, this.now());
      const due = this.now() + Math.max(0, following.delayMs);
      playing.timer = setTimeout(() => {
        if (this.destroyed) return;
        playing.index += 1;
        // Timers slow down in a tab nobody is looking at: what is already past is not played out.
        let late = this.now() - due;
        while (late > CATCH_UP_MS && playing.index < beats.length - 1 && !awaitedBlock(beats[playing.index + 1]!, playing.place)) {
          playing.index += 1;
          late -= Math.max(0, beats[playing.index]!.delayMs);
        }
        this.show(key, playing);
      }, Math.max(0, following.delayMs));
      return;
    }
    this.finish(key, playing, this.now());
  }

  /** Names of new blocks are looked up until the room has every one of them. */
  private locate(playing: Playing) {
    const { place, performance } = playing;
    if (!place || place.names.size >= place.edit.added.size) return;
    const live = this.readLive(performance);
    if (live) playing.place = performancePlace(performance, live, place.edit);
  }

  /** A new paragraph is written once it is in the document: the hand waits at its place. */
  private awaitBlock(key: string, playing: Playing, following: AiStreamBeat, since: number) {
    playing.timer = setTimeout(() => {
      if (this.destroyed) return;
      this.locate(playing);
      if (awaitedBlock(following, playing.place)) {
        if (this.now() - since < COMMIT_WAIT_MS) return this.awaitBlock(key, playing, following, since);
        return this.release(key, playing.performance);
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
    if (!landed) return this.release(key, performance);
    this.records.set(performance.actor.clientId, settlePresence(performance, beats, playing.place));
    this.onChange();
    const settle = this.speed() === "fast" ? FAST_SETTLE_MS : SETTLE_MS;
    this.ends.set(key, this.now() + settle);
    playing.timer = setTimeout(() => {
      if (this.destroyed) return;
      const waiting = this.queues.get(key)?.length ?? 0;
      if (!waiting) {
        this.records.delete(performance.actor.clientId);
        this.onChange();
      }
      this.playing.delete(key);
      this.next(key);
    }, settle);
  }
}

const BLOCKS_PATH = /^\/content\/blocks(?:\/|$)/;

/**
 * Whether the room has the edit. A document is asked block by block: other
 * people may be writing in it too, and a Word file names a new paragraph itself.
 */
function hasLanded(performance: AiPerformance, place: PerformancePlace | null, live: ArtifactLiveValue): boolean {
  const patches = place ? performance.after.filter((patch) => !BLOCKS_PATH.test(patch.path)) : performance.after;
  if (!patches.every((patch) => holds(valueAtPath(live, patch.path), patch.value))) return false;
  if (!place) return true;
  const { edit } = place;
  const { names } = performancePlace(performance, live, edit)!;
  const room = new Map(blocksOf(live).map((block) => [block.id, block]));
  if ([...edit.removed].some((id) => room.has(id))) return false;
  if ([...edit.added.keys()].some((id) => !names.has(id))) return false;
  return [...edit.changed].every(([id, { before, after }]) => {
    const now = room.get(id);
    // Gone since, by someone else's hand: there is nothing left to wait for.
    if (!now) return true;
    if (before.text !== after.text) return now.text === after.text;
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
