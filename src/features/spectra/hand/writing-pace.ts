import { HAND_PACE } from "./motion";

/*
 * The pace Spectra writes at on screen (docs/design/LIFE.md, "Spectra's
 * cursor"): one steady pace that breathes at commas, full stops and new
 * paragraphs. Only a long text goes quicker, and evenly from its start, so
 * nobody waits long and nothing ever comes in a burst.
 */

/** How long one word takes, with the breath after it. */
export function wordMs(word: string): number {
  const said = word.trim();
  const breath = /[.!?]["”')]?$/.test(said) ? 150 : /[,:;]$/.test(said) ? 55 : 0;
  return (31 + 3.4 * word.length + breath) / HAND_PACE;
}

/** Before the first word of the next paragraph, row or card. */
export const PLACE_MS = 190 / HAND_PACE;
/** A picture, a chart or a rule comes in as one thing. */
export const THING_MS = 420;
/** How long a word takes to dry from Spectra's colour to the page's. */
export const INK_MS = 420;

/** All that is left is on the page within about this long. */
const LEFT_MS = 15_000;
/** More of it is still coming: this much may wait to be written. */
const AHEAD_MS = 8_000;
const FASTEST = 3;

/** How much quicker than its own pace to write, with `leftMs` of writing left at that pace. */
export function hurry(leftMs: number, whole: boolean): number {
  return Math.min(FASTEST, Math.max(1, leftMs / (whole ? LEFT_MS : AHEAD_MS)));
}

/** The pace changes little by little; a step up in it would read as a jump. */
export const easeHurry = (now: number, want: number, dtMs: number) => now + (want - now) * Math.min(1, dtMs / 900);

/** A slow frame is not made up for: the writing goes on from where it was. */
export const MAX_FRAME_MS = 60;
