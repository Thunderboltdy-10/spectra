import type { ArtifactTypeKey } from "../artifacts/types";
import { formatBeats } from "./format-beats";
import { aiInteractionFrame, aiSettleFrame } from "../ai/ai-interaction-frames";
import type { ArtifactLiveValue } from "./artifact-yjs-model";
import {
  artifactLivePreviewPatches,
  valueAtPath,
  type ArtifactLivePreviewPatch,
} from "./artifact-live-preview";
import { hashSeed } from "./hand/random";
import { idAmong } from "../lenses/written-block-ids";
import {
  buildArtifactLivePreviewBeats,
  type AiStreamBeat,
} from "./interaction-choreography";
import { blocksOf, editBlocks, idsInRoom, lettersWritten, namesOf, withTablesRead, wordsOnPage, type EditBlocks } from "./room-blocks";
import type { DocumentStage, DocumentStageBlock } from "./types";
import type { ActorIdentity, InteractionAct } from "./interaction-model";

/*
 * An AI edit as one performance.
 *
 * The server sends each edit once: who is acting, what changed (the values at
 * the changed paths, before and after) and a seed. Every viewer expands it
 * locally into the same human-paced gestures (the hand), so motion is smooth
 * at the viewer's frame rate, nothing is streamed frame by frame, and the
 * durable write never waits for the animation. The edit itself is committed
 * straight away; viewers show the performance over it until it ends.
 */

export const PERFORMANCE_FIELD = "performances";
/** The most recent performances an actor keeps in its presence. */
export const MAX_KEPT_PERFORMANCES = 6;
/** A performance whose end passed this long ago is history: show the result. */
const STALE_AFTER_END_MS = 2_500;
/** Above this the payload is not worth sending; the edit just lands. */
export const MAX_PERFORMANCE_BYTES = 240_000;

export type AiPerformance = {
  v: 1;
  id: string;
  runId: string;
  operationId: string;
  artifactId: string;
  typeKey: ArtifactTypeKey;
  actor: ActorIdentity;
  regionIds: string[];
  /** Epoch ms the performance starts (the next one in a run starts after this one ends). */
  startAt: number;
  /** When it was made, for one kept until its artifact is opened: what a run did plays in the order it did it. */
  madeAt?: number;
  /** The server's estimate of how long it plays, for queueing. */
  estimateMs: number;
  seed: number;
  tempo: number;
  choreography?: { target: string; region?: string };
  before: ArtifactLivePreviewPatch[];
  after: ArtifactLivePreviewPatch[];
  /** The write it shows was refused: viewers stop the hand where it is. */
  withdrawn?: true;
};

/** Mirrors that the editor rebuilds itself from the semantic blocks. */
const DERIVED_CONTENT = new Set(["/content/tiptap"]);

function setPointer(root: unknown, path: string, value: unknown): unknown {
  if (!path || path === "/") return value;
  const segments = path
    .replace(/^\//, "")
    .split("/")
    .map((segment) => segment.replaceAll("~1", "/").replaceAll("~0", "~"));
  const copy = (node: unknown): Record<string, unknown> | unknown[] =>
    Array.isArray(node) ? [...node] : node && typeof node === "object" ? { ...(node as Record<string, unknown>) } : {};
  const top = copy(root);
  let cursor: Record<string, unknown> | unknown[] = top;
  segments.forEach((segment, index) => {
    const key = Array.isArray(cursor) ? Number(segment) : segment;
    if (index === segments.length - 1) {
      if (value === undefined && !Array.isArray(cursor)) delete (cursor as Record<string, unknown>)[segment];
      else (cursor as Record<string | number, unknown>)[key] = value;
      return;
    }
    const next = copy((cursor as Record<string | number, unknown>)[key]);
    (cursor as Record<string | number, unknown>)[key] = next;
    cursor = next;
  });
  return top;
}

function applyPatches(value: ArtifactLiveValue, patches: readonly ArtifactLivePreviewPatch[]) {
  let next: unknown = value;
  for (const patch of patches) next = setPointer(next, patch.path, patch.value);
  return next as ArtifactLiveValue;
}

function diffPaths(
  before: unknown,
  after: unknown,
  path: string,
  out: ArtifactLivePreviewPatch[],
  items: NonNullable<ArtifactLivePreviewPatch["items"]> = [],
) {
  const found = (value: unknown) => out.push({ path: path || "/", value, ...(items.length ? { items } : {}) });
  if (Object.is(before, after) || DERIVED_CONTENT.has(path)) return;
  if (Array.isArray(before) && Array.isArray(after)) {
    // A list that grows or shrinks travels whole; same length diffs per item.
    if (before.length !== after.length) {
      found(after);
      return;
    }
    const step = path.split("/").length - 1;
    after.forEach((item, index) => {
      const [was, is] = [itemId(before[index]), itemId(item)];
      diffPaths(before[index], item, `${path}/${index}`, out, was && is ? [...items, [step, was, is]] : items);
    });
    return;
  }
  if (
    before && after && typeof before === "object" && typeof after === "object" &&
    !Array.isArray(before) && !Array.isArray(after)
  ) {
    const left = before as Record<string, unknown>;
    const right = after as Record<string, unknown>;
    for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
      const child = `${path}/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`;
      diffPaths(left[key], right[key], child, out, items);
    }
    return;
  }
  found(after);
}

function itemId(item: unknown): string {
  const id = item && typeof item === "object" ? (item as { id?: unknown }).id : undefined;
  return typeof id === "string" ? id : "";
}

/**
 * The edit as this document has its places now. Another edit may have moved
 * what stands above, so an item is looked for by its id, not by its number; one
 * that is gone has nothing to show any more.
 */
export function performanceOn(performance: AiPerformance, live: ArtifactLiveValue): AiPerformance {
  if (!performance.after.some((patch) => patch.items?.length)) return performance;
  const place = (patch: ArtifactLivePreviewPatch): string | null => {
    const steps = patch.path.replace(/^\//, "").split("/");
    for (const [step, before, after] of patch.items ?? []) {
      const list = valueAtPath(live, `/${steps.slice(0, step).join("/")}`);
      if (!Array.isArray(list)) return null;
      const ids = list.map(itemId);
      let at = [ids.indexOf(before), ids.indexOf(after)].find((index) => index >= 0);
      if (at === undefined) {
        // A block that has been to its Word file goes by the file's name for it.
        const known = new Set(ids);
        const name = ["paragraph", "table"].flatMap((type) => [before, after].map((id) => idAmong({ id, type }, known))).find(Boolean);
        if (!name) return null;
        at = ids.indexOf(name);
      }
      steps[step] = String(at);
    }
    return `/${steps.join("/")}`;
  };
  const paths = performance.after.map(place);
  const placed = (patches: readonly ArtifactLivePreviewPatch[]) =>
    patches.flatMap((patch, index) => (paths[index] === null ? [] : [{ ...patch, path: paths[index]! }]));
  return { ...performance, before: placed(performance.before), after: placed(performance.after) };
}

/**
 * The changed paths of an edit, with their values on each side. Lists that
 * change length travel whole, so either side rebuilds exactly from any copy of
 * the document, whether or not the commit has reached it yet.
 */
export function performancePatches(base: ArtifactLiveValue, desired: ArtifactLiveValue) {
  const after: ArtifactLivePreviewPatch[] = [];
  diffPaths(base, desired, "", after);
  return {
    after,
    before: after.map((patch) => ({ ...patch, value: valueAtPath(base, patch.path) })),
  };
}

/** Rebuild both sides from whatever the viewer's document holds now. */
export function performanceSides(sent: AiPerformance, live: ArtifactLiveValue) {
  const performance = performanceOn(sent, live);
  return {
    base: applyPatches(live, performance.before),
    desired: applyPatches(live, performance.after),
  };
}

/** A page replaced whole, such as a new document's starter line, is written on a clean page. */
function withoutReplacedPage(base: ArtifactLiveValue, desired: ArtifactLiveValue): ArtifactLiveValue {
  const [before, after] = [blocksOf(base), new Set(blocksOf(desired).map((block) => block.id))];
  if (!before.length || !after.size || before.some((block) => after.has(block.id))) return base;
  return { ...base, content: { ...(base.content as Record<string, unknown>), blocks: [] } } as ArtifactLiveValue;
}

export function performanceBeats(performance: AiPerformance, live: ArtifactLiveValue): AiStreamBeat[] {
  const sides = performanceSides(performance, live);
  const { desired } = sides;
  const base = performance.typeKey === "document" ? withTablesRead(withoutReplacedPage(sides.base, desired), desired) : sides.base;
  const pacing = { seed: performance.seed, tempo: performance.tempo };
  const formatting = performance.typeKey === "document" ? formatBeats(base, desired) : null;
  if (formatting) return formatting;
  // In a document, words already on the page change first: that can be shown at
  // once, while a new paragraph has to be in the room before it can be drawn.
  const rewritten = performance.typeKey === "document" ? rewrittenOnly(base, desired) : null;
  const beats = rewritten
    ? [
        ...buildArtifactLivePreviewBeats(base, rewritten, performance.choreography, pacing),
        ...buildArtifactLivePreviewBeats(rewritten, desired, undefined, pacing),
      ]
    : buildArtifactLivePreviewBeats(base, desired, performance.choreography, pacing);
  return performance.typeKey === "document" ? withoutStyleTrips(beats, base) : beats;
}

/** A new paragraph comes with its style, and the outline follows the headings: nobody goes back over either. */
function withoutStyleTrips(beats: AiStreamBeat[], base: ArtifactLiveValue): AiStreamBeat[] {
  const before = new Set(blocksOf(base).map((block) => block.id));
  const kept: AiStreamBeat[] = [];
  beats.forEach((beat, index) => {
    const at = beat.focusPath && /\/blocks\/[^/]+\/attrs(\/|$)/.test(beat.focusPath) ? stableBlockPath(beat.focusPath, beat.value).blockId : undefined;
    if (!beat.focusPath?.startsWith("/content/outline") && (!at || before.has(at))) kept.push(beat);
    else if (index === beats.length - 1 && kept.length) kept[kept.length - 1] = { ...kept.at(-1)!, value: beat.value };
  });
  return kept;
}

/** The document with its rewritten blocks done and its new ones still to come; null when it is not both. */
function rewrittenOnly(base: ArtifactLiveValue, desired: ArtifactLiveValue): ArtifactLiveValue | null {
  const edit = editBlocks(base, desired);
  if (!edit.added.size || !edit.changed.size) return null;
  const blocks = (base.content as { blocks: Array<{ id?: unknown }> }).blocks.map((block) =>
    typeof block?.id === "string" ? edit.changed.get(block.id)?.after.record ?? block : block);
  return { ...base, content: { ...(base.content as Record<string, unknown>), blocks } } as ArtifactLiveValue;
}

/**
 * What a viewer needs to place a performance in its own copy of the document:
 * the blocks the edit adds and changes, and the names they have there now.
 */
export type PerformancePlace = { edit: EditBlocks; names: ReadonlyMap<string, string>; live: ArtifactLiveValue };

export function performancePlace(performance: AiPerformance, live: ArtifactLiveValue, edit?: EditBlocks): PerformancePlace | null {
  if (performance.typeKey !== "document") return null;
  const { base, desired } = performanceSides(performance, live);
  const blocks = edit ?? editBlocks(base, desired);
  return { edit: blocks, names: idsInRoom(blocks, live), live };
}

/** The block a beat works in, when the edit adds it and the room does not have it yet. */
export function awaitedBlock(beat: AiStreamBeat, place: PerformancePlace | null): string | null {
  if (!place || !beat.focusPath) return null;
  const { blockId } = stableBlockPath(beat.focusPath, beat.value);
  return blockId && place.edit.added.has(blockId) && !place.names.has(blockId) ? blockId : null;
}

export function beatsDuration(beats: readonly AiStreamBeat[]) {
  return beats.reduce((total, beat) => total + Math.max(0, beat.delayMs), 0);
}

export function performanceIsStale(performance: AiPerformance, now: number) {
  return now > performance.startAt + performance.estimateMs + STALE_AFTER_END_MS;
}

/**
 * The tempo for the next performance of a run: a backlog compresses the hand,
 * so the screen never trails the work by more than a few seconds.
 */
export function tempoForBacklog(backlogMs: number) {
  if (backlogMs <= 600) return 1;
  return Math.max(0.25, 1 / (1 + (backlogMs - 600) / 3_500));
}

function actForBeat(beat: AiStreamBeat, previous: AiStreamBeat | undefined, before: unknown, after: unknown): InteractionAct | undefined {
  if (beat.menu?.open) {
    if (!previous?.menu?.open) return { kind: "menuOpen" };
    if (!Object.is(before, after)) return { kind: "menuSelect", option: beat.menu.highlighted ?? String(after ?? "") };
    if (previous.menu.highlighted !== beat.menu.highlighted) return { kind: "menuNavigate", option: beat.menu.highlighted ?? "" };
    return { kind: "menuOpen" };
  }
  if (beat.menu === null && previous?.menu?.open) return { kind: "menuClose" };
  switch (beat.interaction?.kind) {
    case "pointer":
      return { kind: "hover" };
    case "focus":
      return { kind: "focus" };
    case "toggle":
      return !Object.is(before, after) ? { kind: "toggle", value: Boolean(after) } : { kind: "press" };
    case "dragging":
      return beat.gesturePhase === "release" ? { kind: "dragRelease" } : beat.gesturePhase === "move" ? { kind: "dragMove" } : { kind: "dragStart" };
    case "resizing":
      return beat.gesturePhase === "release" ? { kind: "resizeRelease" } : beat.gesturePhase === "move" ? { kind: "resizeMove" } : { kind: "resizeStart" };
    default:
      return undefined;
  }
}

function stableBlockPath(path: string, value: ArtifactLiveValue) {
  const match = path.match(/\/(?:content\/)?blocks\/(?:id:)?([^/]+)/i);
  let blockId = match ? decodeURIComponent(match[1]!) : undefined;
  if (blockId && /^\d+$/.test(blockId)) {
    const blocks = (value.content as { blocks?: Array<{ id?: unknown }> } | undefined)?.blocks;
    const indexed = Array.isArray(blocks) ? blocks[Number(blockId)] : undefined;
    blockId = indexed && typeof indexed.id === "string" ? indexed.id : undefined;
  }
  const relative = path.startsWith("/content/") ? path.slice("/content".length) : path;
  // Speculation patches by index; the editor's DOM is addressed by stable id.
  const framePath = blockId && match ? relative.replace(/^\/blocks\/(?:id:)?[^/]+/i, `/blocks/id:${encodeURIComponent(blockId)}`) : relative;
  return { blockId, framePath };
}

/**
 * Where the hand is, in this viewer's document. A block the edit adds goes by
 * the name the room has for it. One that is not there yet is reached the way a
 * person makes it: from the end of the block before it.
 */
function inRoom(
  at: { blockId: string | undefined; framePath: string },
  beats: readonly AiStreamBeat[],
  index: number,
  place: PerformancePlace | null,
): { blockId: string | undefined; framePath: string; offset?: number } {
  if (!place?.edit.added.size) return at;
  let blockId = at.blockId;
  // The hand goes to the list of blocks to add one: that is the new block's place.
  if (!blockId && at.framePath === "/blocks")
    for (let next = index + 1; next < beats.length && !blockId; next += 1)
      blockId = beats[next]!.focusPath ? stableBlockPath(beats[next]!.focusPath!, beats[next]!.value).blockId : undefined;
  if (!blockId || !place.edit.added.has(blockId)) return at;
  const there = place.names.get(blockId);
  const pathTo = (id: string) => `/blocks/id:${encodeURIComponent(id)}`;
  if (there && at.blockId) {
    const framePath = at.framePath.replace(/^\/blocks\/[^/]+/, pathTo(there));
    // Just made, nothing in it yet: the caret is at its start.
    return beats[index]!.interaction?.kind === "typing" ? { blockId: there, framePath } : { blockId: there, framePath, offset: 0 };
  }
  const position = place.edit.order.findIndex((block) => block.id === blockId);
  const before = place.edit.order[position - 1];
  if (!before) return at;
  const id = place.names.get(before.id) ?? before.id;
  const now = blocksOf(place.live).find((block) => block.id === id);
  if (!now) return at;
  return { blockId: id, framePath: `${pathTo(id)}/text`, offset: now.text.length };
}

/**
 * The presence record a viewer shows for one beat: exactly the shape a live
 * collaborator publishes, so every presence surface renders it unchanged.
 */
export function beatPresence(
  performance: AiPerformance,
  beats: readonly AiStreamBeat[],
  index: number,
  base: ArtifactLiveValue,
  place: PerformancePlace | null = null,
): Record<string, unknown> {
  const beat = beats[index]!;
  const previous = index > 0 ? beats[index - 1]!.value : base;
  // Every path the edit touches, at this beat's value: complete over either
  // side, so the overlay is right whether or not the commit has arrived.
  const previewPatches = performance.after.map((patch) => ({
    path: patch.path,
    value: valueAtPath(beat.value, patch.path),
  }));
  const deltaPatches = artifactLivePreviewPatches(previous, beat.value);
  const focusPath =
    beat.focusPath ?? deltaPatches[0]?.path ?? previewPatches[0]?.path ?? "/";
  const { blockId, framePath, offset: seam } = inRoom(stableBlockPath(focusPath, beat.value), beats, index, place);
  const regionId =
    performance.regionIds.find((region) => blockId && (region === blockId || region.endsWith(`:${blockId}`) || region.includes(blockId))) ??
    performance.regionIds.find((region) => focusPath.includes(region.replace(/^.*:/, ""))) ??
    performance.regionIds[0];
  const focusValue = valueAtPath(beat.value, focusPath);
  const caretOffset =
    seam ?? (typeof beat.caretOffset === "number" ? beat.caretOffset : typeof focusValue === "string" ? focusValue.length : 0);
  const lineIndex = seam === undefined && typeof beat.lineIndex === "number" ? beat.lineIndex : 0;
  const selecting = seam === undefined && typeof beat.selectionEnd === "number" && beat.selectionEnd > 0;
  const selectionStart = selecting ? (beat.selectionStart ?? 0) : caretOffset;
  const selectionEnd = selecting ? beat.selectionEnd! : caretOffset;
  const linePoint = (offset: number) => (lineIndex > 0 ? { offset, line: lineIndex } : { offset });
  // Reaching for a word: the hand travels to the glyph it is about to click.
  const reaching = beat.interaction?.kind === "pointer" && typeof focusValue === "string";
  const act: InteractionAct | undefined = seam !== undefined
    ? { kind: "caret", point: { offset: seam } }
    : selecting
    ? { kind: "select", span: { anchor: linePoint(selectionStart), head: linePoint(selectionEnd) } }
    : reaching
      ? { kind: "caret", point: linePoint(caretOffset) }
      : actForBeat(beat, beats[index - 1], valueAtPath(previous, focusPath), focusValue);
  const interactionState = aiInteractionFrame({
    artifactId: performance.artifactId,
    typeKey: performance.typeKey,
    actor: performance.actor,
    path: framePath,
    ...(regionId ? { regionId } : {}),
    before: valueAtPath(previous, focusPath),
    after: focusValue,
    ...(act ? { act } : {}),
    ...(beat.focusPart ? { part: beat.focusPart } : {}),
    ...(beat.menu === null
      ? { menu: null }
      : beat.menu?.open && beat.menu.label
        ? {
            menu: {
              label: beat.menu.label,
              options: beat.menu.options ?? [],
              ...(beat.menu.highlighted ? { highlighted: beat.menu.highlighted } : {}),
            },
          }
        : {}),
    sequence: index,
    patches: previewPatches.map((patch) => ({ path: patch.path, value: patch.value })),
    ...(regionId ? { heldRegionIds: [regionId] } : {}),
  });
  const gesture = beat.previewGesture ?? (beat.menu?.open ? "selecting" : "typing");
  const stage = documentStage(performance, beats, index, base, place);
  return {
    ...identityRecord(performance),
    ...(stage ? { documentStage: stage } : {}),
    interactionState: beat.press ? { ...interactionState, press: beat.press } : interactionState,
    ...(regionId ? { activeRegionId: regionId, activeRegionIds: [regionId] } : {}),
    ...(previewPatches.length ? { previewPatches } : {}),
    previewSequence: index,
    previewPhase: "streaming",
    previewGesture: gesture,
    ...(beat.interaction !== undefined ? { interaction: beat.interaction } : {}),
    menu: beat.menu ?? null,
    ...(blockId && (typeof focusValue === "string" || selecting)
      ? {
          selection: {
            kind: "text",
            collapsed: !selecting,
            ranges: [{ blockId, startOffset: selectionStart, endOffset: selectionEnd, lineIndex }],
          },
        }
      : { selection: null }),
    cursor: {
      x: 0.5,
      y: 0.42,
      updatedAt: Date.now(),
      mode: beat.cursorMode ?? (selecting || beat.menu?.open ? "selecting" : "typing"),
      anchor: blockId
        ? { kind: "block", id: blockId, charOffset: selecting ? selectionEnd : caretOffset, lineIndex }
        : { kind: "path", id: focusPath, charOffset: selecting ? selectionEnd : caretOffset, lineIndex },
    },
  };
}

/**
 * A shared document stays bound to its room while the AI performs in it, so a
 * viewer who is not following still has the committed words on screen. This
 * says, for every block the edit adds or rewrites, how far the hand has got:
 * a block it has not reached is not there yet, a work it is carrying in is
 * opening its place, and a block it is writing reads as written so far.
 * A block it has finished stays said until the last beat, because the room may
 * not have the edit yet: the old words must not come back in between.
 * Blocks the edit does not touch are left alone, so a person writing in the
 * same document at the same time is never hidden.
 */
export function documentStage(
  performance: AiPerformance,
  beats: readonly AiStreamBeat[],
  index: number,
  base: ArtifactLiveValue,
  place: PerformancePlace | null = null,
): DocumentStage | undefined {
  if (performance.typeKey !== "document") return undefined;
  const beat = beats[index]!;
  const before = new Map(blocksOf(base).map((block) => [block.id, block]));
  const now = new Map(blocksOf(beat.value).map((block) => [block.id, block]));
  const carry = beat.carry;
  const blocks: DocumentStageBlock[] = [];
  for (const end of blocksOf(beats.at(-1)?.value)) {
    const start = before.get(end.id);
    const current = now.get(end.id);
    const ids = start ? [end.id] : namesOf(end, place?.names);
    const say = (block: DistributiveOmit<DocumentStageBlock, "id">) => {
      for (const id of ids) blocks.push({ ...block, id });
    };
    if (carry?.blockId === end.id) {
      say({ state: carry.phase === "drop" ? "placed" : "arriving" });
      continue;
    }
    const isWork = holdsWork(end.record);
    if (!start && (!current || (isWork && !holdsWork(current.record)))) {
      say({ state: "pending" });
      continue;
    }
    // A work set into the page has no words of its own to write.
    if (isWork) continue;
    const { from, to, text } = lettersWritten(start, current, end);
    if (!start || from !== to) say({ state: "writing", text, from, to });
  }
  if (!blocks.length && !carry) return undefined;
  let flightMs: number | undefined;
  if (carry && carry.phase !== "drop") {
    flightMs = 0;
    for (let next = index + 1; next < beats.length; next += 1) {
      flightMs += Math.max(0, beats[next]!.delayMs);
      if (beats[next]!.carry?.phase === "drop") break;
    }
  }
  return {
    operationId: performance.operationId,
    blocks,
    ...(carry ? { carry: { ...carry, ...(flightMs !== undefined ? { flightMs } : {}) } } : {}),
  };
}

/**
 * What a performance still in line leaves as it was. The room has its edit
 * already; shown now, it would be on the page finished and then be written
 * over again. New blocks wait unseen and changed ones keep their old words.
 */
export function waitingStage(performance: AiPerformance, live: ArtifactLiveValue): DocumentStageBlock[] {
  const place = performancePlace(performance, live);
  if (!place) return [];
  const blocks: DocumentStageBlock[] = [];
  for (const [id, block] of place.edit.added)
    for (const name of namesOf(block, place.names)) blocks.push({ id: name || id, state: "pending" });
  for (const [id, { before, after }] of place.edit.changed) {
    if (holdsWork(after.record)) continue;
    const { from, to } = lettersWritten(before, before, after);
    if (from !== to) blocks.push({ id, state: "writing", text: wordsOnPage(before), from, to });
  }
  return blocks;
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

function holdsWork(record: Record<string, unknown>) {
  const reference = record.reference;
  return Boolean(reference && typeof reference === "object" && Object.values(reference).some((entry) => typeof entry === "string" && entry));
}

/** The record held on the finished control for a moment after the last beat. */
export function settlePresence(
  performance: AiPerformance,
  beats: readonly AiStreamBeat[],
  place: PerformancePlace | null = null,
): Record<string, unknown> {
  const last = beats.at(-1);
  // The hand rests where it last worked, never on the whole artifact.
  const path = beats.findLast((beat) => beat.focusPath)?.focusPath ?? performance.after[0]?.path ?? "/";
  const { framePath } = last ? inRoom(stableBlockPath(path, last.value), beats, beats.length - 1, place) : { framePath: path };
  return {
    ...identityRecord(performance),
    interactionState: aiSettleFrame({
      artifactId: performance.artifactId,
      typeKey: performance.typeKey,
      actor: performance.actor,
      path: framePath,
      ...(performance.regionIds[0] ? { regionId: performance.regionIds[0] } : {}),
      before: undefined,
      after: undefined,
      sequence: beats.length,
    }),
    menu: null,
    selection: null,
  };
}

/** The same identity fields the AI's own connection publishes. */
function identityRecord(performance: AiPerformance) {
  const actor = performance.actor;
  return {
    clientId: actor.clientId,
    ...(actor.ownerAccountId ? { accountId: actor.ownerAccountId } : {}),
    name: actor.name,
    displayName: actor.name,
    actorKind: actor.kind,
    runId: performance.runId,
    operationId: performance.operationId,
  };
}

/** One seed per operation: every viewer plays the same hand. */
export function performanceSeed(operationId: string) {
  return hashSeed(operationId);
}

export function readPerformances(user: unknown): AiPerformance[] {
  if (!user || typeof user !== "object") return [];
  const list = (user as Record<string, unknown>)[PERFORMANCE_FIELD];
  if (!Array.isArray(list)) return [];
  return list.filter(
    (entry): entry is AiPerformance =>
      Boolean(entry) &&
      typeof entry === "object" &&
      (entry as AiPerformance).v === 1 &&
      typeof (entry as AiPerformance).id === "string" &&
      typeof (entry as AiPerformance).typeKey === "string" &&
      Array.isArray((entry as AiPerformance).after) &&
      Array.isArray((entry as AiPerformance).before),
  );
}
