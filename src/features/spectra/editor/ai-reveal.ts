/*
 * The pace Spectra's writing is shown at (docs/workspace/07-ai.md, "Writing
 * inside artifacts"). The words are already saved when they arrive; only how
 * fast they appear is paced: about 40 words a second at the start of a write,
 * rising to 80 for long ones, so 400 words show in under 6 seconds. Faster than
 * a person types, slow enough to follow, never a paragraph in one frame.
 *
 * Text already on screen stays on screen: only the words after what the
 * person can already see are paced, so nothing ever disappears and
 * reappears. The person's own typing ends the reveal at once.
 */

export const REVEAL_START_WPS = 40;
export const REVEAL_TOP_WPS = 80;
/** How long the pace takes to rise from 40 to 80 words a second. */
export const REVEAL_RAMP_MS = 2_000;

/** Words shown `ms` after a write started: 40/s rising linearly to 80/s over the ramp, then 80/s. */
export function wordsRevealedAt(ms: number): number {
  const t = Math.max(0, ms) / 1000;
  const ramp = REVEAL_RAMP_MS / 1000;
  const acceleration = (REVEAL_TOP_WPS - REVEAL_START_WPS) / ramp;
  if (t <= ramp) return REVEAL_START_WPS * t + (acceleration * t * t) / 2;
  const atRamp = REVEAL_START_WPS * ramp + (acceleration * ramp * ramp) / 2;
  return atRamp + REVEAL_TOP_WPS * (t - ramp);
}

/** However much is written, it is all on the page within this long. */
export const REVEAL_MAX_MS = 6_000;

/** The other way round: how long after a write started `words` words are shown. */
export function msToReveal(words: number): number {
  if (words <= 0) return 0;
  const ramp = REVEAL_RAMP_MS / 1000;
  const acceleration = (REVEAL_TOP_WPS - REVEAL_START_WPS) / ramp;
  const atRamp = REVEAL_START_WPS * ramp + (acceleration * ramp * ramp) / 2;
  const seconds = words <= atRamp
    ? (Math.sqrt(REVEAL_START_WPS ** 2 + 2 * acceleration * words) - REVEAL_START_WPS) / acceleration
    : ramp + (words - atRamp) / REVEAL_TOP_WPS;
  return seconds * 1000;
}

function commonPrefix(left: string, right: string): number {
  const length = Math.min(left.length, right.length);
  let index = 0;
  while (index < length && left.charCodeAt(index) === right.charCodeAt(index)) index += 1;
  return index;
}

/** How many words `text` has past what is already shown (`shown`). */
export function wordsAfter(shown: string, text: string): number {
  return (text.slice(commonPrefix(shown, text)).match(/\S+/g) ?? []).length;
}

/**
 * `text` as far as `words` words past what `shown` already has. Spaces after a
 * word come with it, so the next word never sticks to the last one.
 */
export function revealedText(shown: string, text: string, words: number): string {
  const kept = commonPrefix(shown, text);
  if (words <= 0) return text.slice(0, kept);
  const rest = text.slice(kept);
  const pattern = /\s*\S+\s*/g;
  let end = 0;
  let count = 0;
  while (count < words) {
    const match = pattern.exec(rest);
    if (!match) return text;
    end = match.index + match[0].length;
    count += 1;
  }
  return text.slice(0, kept + end);
}

type Reveal = { shown: string; text: string; startedAt: number };

export type RevealEntry = { key: string; text: string };

/**
 * One reveal per block being written. Feed it every frame's blocks (the
 * writer's whole text so far, and what the block showed before); it answers
 * what to draw now. A block whose writer has finished keeps being revealed
 * until its words are all shown, so the switch to the saved text changes
 * nothing on screen.
 */
export class AiTextReveal {
  private reveals = new Map<string, Reveal>();

  constructor(private readonly clock: () => number = () => Date.now()) {}

  /**
   * What to draw for each block now, including finished blocks still being
   * revealed. `before(key)` is the block's text before this write.
   */
  frame(entries: readonly RevealEntry[], before: (key: string) => string, reduced = false): RevealEntry[] {
    const now = this.clock();
    const live = new Set<string>();
    const out: RevealEntry[] = [];
    for (const entry of entries) {
      live.add(entry.key);
      if (reduced) {
        this.reveals.delete(entry.key);
        out.push(entry);
        continue;
      }
      let reveal = this.reveals.get(entry.key);
      if (!reveal) {
        reveal = { shown: before(entry.key), text: entry.text, startedAt: now };
        this.reveals.set(entry.key, reveal);
      }
      reveal.text = entry.text;
      out.push({ key: entry.key, text: this.textOf(reveal, now) });
    }
    for (const [key, reveal] of this.reveals) {
      if (live.has(key)) continue;
      if (this.done(reveal, now)) {
        this.reveals.delete(key);
        continue;
      }
      out.push({ key, text: this.textOf(reveal, now) });
    }
    return out;
  }

  /** Whether any block still has words to show. */
  pending(): boolean {
    const now = this.clock();
    for (const reveal of this.reveals.values()) if (!this.done(reveal, now)) return true;
    return false;
  }

  /**
   * Show everything now: the person started typing. A block still being
   * written stays shown in full; its reveal is not restarted.
   */
  finish(): void {
    for (const reveal of this.reveals.values()) reveal.startedAt = Number.NEGATIVE_INFINITY;
  }

  private textOf(reveal: Reveal, now: number) {
    return revealedText(reveal.shown, reveal.text, Math.floor(wordsRevealedAt(now - reveal.startedAt)));
  }

  private done(reveal: Reveal, now: number) {
    return wordsRevealedAt(now - reveal.startedAt) >= wordsAfter(reveal.shown, reveal.text);
  }
}
