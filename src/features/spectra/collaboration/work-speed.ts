import { valueAtPath, withStringAt } from "./artifact-live-preview";
import { type AiStreamBeat } from "./interaction-choreography";
import { pointForOffset } from "./text-transition";
import { hurry, wordMs } from "../hand/writing-pace";

/*
 * How fast the AI's work is shown. The edit is committed the moment it is
 * ready; this only paces its performance on screen.
 *
 * - fast (the default): the work appears as it arrives, at the pace of streamed
 *   text, with a short glide so it still reads as being written. In a document
 *   the words come at the pace Spectra writes at (hand/writing-pace.ts), and
 *   the hand is always where they are appearing: both follow these beats.
 * - medium: the hand is there, with the pauses taken out.
 * - slow: the full human-paced performance.
 */

export type WorkSpeed = "fast" | "medium" | "slow";

export const WORK_SPEEDS: readonly WorkSpeed[] = ["slow", "medium", "fast"];

/** The app shows the work as fast as it comes, watched or not; the slower ones are for the public pages' scenes. */
export const currentWorkSpeed = (): WorkSpeed => "fast";

/** One frame: nothing on screen changes faster than this. */
const FRAME_MS = 33;
/** Streamed text runs at about this many characters a second. */
const FAST_CHARS_PER_SECOND = 900;
const FAST_MIN_MS = 180;
const FAST_MAX_MS = 1_400;
/** An edit in several places gives each one this long to be seen, up to a longer end. */
const FAST_PLACE_MS = 420;
const FAST_PLACES_MAX_MS = 2_600;
const MEDIUM_SCALE = 0.3;
const MEDIUM_MAX_MS = 6_000;

function writtenCharacters(beats: readonly AiStreamBeat[]) {
  const first = JSON.stringify(beats[0]?.value ?? "").length;
  const last = JSON.stringify(beats.at(-1)?.value ?? "").length;
  // Words that replace others leave the length as it was: what was typed counts too.
  const typed = beats.filter((beat) => beat.previewGesture === "typing" || beat.previewGesture === "erasing").length;
  return Math.max(typed, Math.abs(last - first));
}

/** How many places the hand works in, one after the other: blocks, cards, slides, not the fields inside them. */
function places(beats: readonly AiStreamBeat[]) {
  let count = 0;
  let at = "";
  for (const { focusPath } of beats) {
    const place = focusPath?.match(/^.*?\/\d+(?=\/|$)/)?.[0] ?? focusPath ?? at;
    if (place !== at) count += 1;
    at = place;
  }
  return count;
}

/** A beat that must survive thinning: a work being carried in, or a menu that opens and closes. */
function isLandmark(beat: AiStreamBeat, previous: AiStreamBeat | undefined) {
  if (beat.carry?.phase !== previous?.carry?.phase) return true;
  return Boolean(beat.menu?.open) !== Boolean(previous?.menu?.open);
}

function scaled(beats: readonly AiStreamBeat[], factor: number) {
  return beats.map((beat) => ({ ...beat, delayMs: Math.max(0, beat.delayMs) * factor }));
}

/** Drops beats that would land within one frame of each other; the time they held moves to the next one kept. */
function thinned(beats: readonly AiStreamBeat[]) {
  const kept: AiStreamBeat[] = [];
  let carried = 0;
  beats.forEach((beat, index) => {
    const last = index === beats.length - 1;
    const waited = carried + beat.delayMs;
    if (index === 0 || last || waited >= FRAME_MS || isLandmark(beat, beats[index - 1])) {
      kept.push({ ...beat, delayMs: Math.round(waited) });
      carried = 0;
      return;
    }
    carried = waited;
  });
  return kept;
}

/** Reaching for the next place, selecting and clearing the old words: together, at most this long. */
const GESTURE_MS = 240;
/** Words are drawn this often: often enough to flow, seldom enough to leave the page free. */
const WORDS_FRAME_MS = 34;

/**
 * A document's beats at the pace Spectra writes a new page: whole words, one
 * steady pace that breathes between sentences, and each move between two
 * places a moment. A long one goes evenly quicker from its first word.
 */
function atWritingPace(beats: readonly AiStreamBeat[]): AiStreamBeat[] {
  const textAt = (beat: AiStreamBeat, path: string) => {
    const text = valueAtPath(beat.value, path);
    return typeof text === "string" ? text : null;
  };
  const writes = (index: number) => {
    const beat = beats[index];
    if (!index || !beat?.focusPath || beat.interaction?.kind !== "typing") return false;
    const text = textAt(beat, beat.focusPath);
    return text !== null && text.length > (textAt(beats[index - 1]!, beat.focusPath) ?? "").length;
  };
  const paced: AiStreamBeat[] = [];
  for (let from = 0; from < beats.length; ) {
    const writing = writes(from);
    const path = beats[from]!.focusPath;
    let to = from + 1;
    while (to < beats.length && writes(to) === writing && (!writing || beats[to]!.focusPath === path)) to += 1;
    const stretch = beats.slice(from, to);
    if (writing) {
      const before = textAt(beats[from - 1]!, path!) ?? "";
      paced.push(...wordByWord(stretch.at(-1)!, before, textAt(stretch.at(-1)!, path!)!));
    } else {
      // Between two stretches of writing, the gestures share one short moment.
      const total = stretch.reduce((sum, beat) => sum + Math.max(0, beat.delayMs), 0);
      const share = total <= GESTURE_MS || stretch.some((beat) => beat.carry) ? 1 : GESTURE_MS / total;
      paced.push(...thinned(heldWhole(scaled(stretch, share))));
    }
    from = to;
  }
  const total = paced.reduce((sum, beat) => sum + beat.delayMs, 0);
  const quicker = hurry(total, true);
  return quicker > 1 ? thinned(scaled(paced, 1 / quicker)) : paced;
}

/** Words are taken hold of in one sweep: the cursor's way across them is the sweep. */
function heldWhole(beats: AiStreamBeat[]): AiStreamBeat[] {
  const kept: AiStreamBeat[] = [];
  let waited = 0;
  beats.forEach((beat, index) => {
    const next = beats[index + 1];
    const same = beat.selectionEnd && next?.selectionEnd && next.focusPath === beat.focusPath && next.selectionStart === beat.selectionStart && next.lineIndex === beat.lineIndex;
    waited += beat.delayMs;
    if (same) return;
    kept.push({ ...beat, delayMs: waited });
    waited = 0;
  });
  return kept;
}

/** One stretch of writing, from `before` to the value `end` leaves, a few whole words at a time. */
function wordByWord(end: AiStreamBeat, before: string, after: string): AiStreamBeat[] {
  const shorter = Math.min(before.length, after.length);
  let start = 0;
  while (start < shorter && before[start] === after[start]) start += 1;
  let tail = 0;
  while (tail < shorter - start && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail += 1;
  const stop = after.length - tail;
  const path = end.focusPath!.split("/").slice(1).map((segment) => segment.replaceAll("~1", "/").replaceAll("~0", "~"));
  const words = [...after.slice(start, stop).matchAll(/\S+\s*/g)];
  if (!words.length) return [end];
  const beats: AiStreamBeat[] = [];
  let shownAt = 0;
  let due = 0;
  words.forEach((word, index) => {
    const at = start + word.index + word[0].length;
    due += wordMs(word[0]);
    const last = index === words.length - 1;
    if (!last && due - shownAt < WORDS_FRAME_MS) return;
    const text = after.slice(0, at) + after.slice(stop);
    const caret = pointForOffset(text, at);
    beats.push({
      ...end,
      ...(last ? {} : { value: withStringAt(end.value, path, text) as AiStreamBeat["value"] }),
      delayMs: Math.round(due - shownAt),
      caretOffset: caret.offset,
      lineIndex: caret.line,
    });
    shownAt = due;
  });
  return beats;
}

/**
 * The beats of one performance at this speed. The content of every beat is
 * unchanged: each still holds the whole value at that moment, so skipping some
 * cannot lose work, and the last beat is always the finished edit.
 */
export function beatsAtSpeed(beats: readonly AiStreamBeat[], at: WorkSpeed, typeKey?: string): AiStreamBeat[] {
  if (beats.length < 2 || at === "slow") return [...beats];
  // Selecting words and pressing their button is short already.
  if (at === "fast" && beats.some((beat) => beat.press)) return [...beats];
  if (at === "fast" && typeKey === "document") return atWritingPace(beats);
  const total = beats.reduce((sum, beat) => sum + Math.max(0, beat.delayMs), 0);
  if (total <= 0) return [...beats];
  if (at === "medium") {
    const target = Math.min(total * MEDIUM_SCALE, MEDIUM_MAX_MS);
    return thinned(scaled(beats, target / total));
  }
  const reading = (writtenCharacters(beats) / FAST_CHARS_PER_SECOND) * 1_000;
  const visits = places(beats);
  const seen = visits > 1 ? Math.min(visits * FAST_PLACE_MS, FAST_PLACES_MAX_MS) : 0;
  const target = Math.min(Math.max(FAST_MIN_MS, seen, Math.min(reading, FAST_MAX_MS)), total);
  return thinned(scaled(beats, target / total));
}
