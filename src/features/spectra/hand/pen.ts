"use client";

import { getSpectraMotionSnapshot } from "../motion/motion-level";
import { easeHurry, hurry, INK_MS, MAX_FRAME_MS, PLACE_MS, THING_MS, wordMs } from "./writing-pace";
import type { Spot } from "./place";

/*
 * Writes a page that is already there. The document is drawn whole, once; what
 * has not been written yet is kept unseen and shown word by word, so nothing on
 * the page is ever drawn twice, moves back or jumps. The editor's own elements
 * are not touched: a style sheet hides what is ahead, the browser's own
 * highlights carry the ink of the newest words.
 */

/** How far it has got: the block, and the letters of it. */
export type PenPlace = { block: number; offset: number };

type Word = { from: number; to: number; text: string; line: number };
/** The text of one block, cut at its lines: a list item, a table cell, a paragraph. */
export type Block = {
  element: HTMLElement;
  nodes: Array<{ node: Text; from: number; line: number }>;
  lines: HTMLElement[];
  words: Word[];
  length: number;
};

export const INK_STEPS = 8;
export const WAIT = "spectra-unwritten";
export const ink = (step: number) => `spectra-ink-${step}`;
export const canInk = () => typeof CSS !== "undefined" && "highlights" in CSS && typeof Highlight === "function";
export function highlight(name: string): Highlight {
  const known = CSS.highlights.get(name);
  if (known) return known;
  const made = new Highlight();
  CSS.highlights.set(name, made);
  return made;
}

const APART = ".page-flow-gap, .ProseMirror-widget, .ProseMirror-trailingBreak, .ProseMirror-separator, .ProseMirror-gapcursor";
const LINES = "li, td, th, p, h1, h2, h3, h4, h5, h6, blockquote, pre, div, figcaption, summary";
/** Drawn by themselves, so they would show ahead of the words around them. */
export const DRAWN = "code, mark, img, svg, .katex, [contenteditable='false'], a, [style*='background']";

/** The way to an element from the page, as a selector that needs nothing written on it. */
export function wayTo(element: Element, page: Element): string {
  let way = "";
  for (let at: Element | null = element; at && at !== page; at = at.parentElement) {
    const index = [...(at.parentElement?.children ?? [])].indexOf(at) + 1;
    way = ` > :nth-child(${index})${way}`;
  }
  return way;
}

let made = 0;

export class Pen {
  readonly key = `pen-${(made += 1)}`;
  whole = false;
  /** One page from start to end: the cursor sets out for it once. */
  readonly leg: number = 0;
  private readonly sheet = document.createElement("style");
  private readonly watcher: MutationObserver;
  private page: HTMLElement | null = null;
  private read: Block | null = null;
  private readAt = -1;
  private stale = true;
  private rules = "";
  private wait: Range | null = null;
  private wet: Array<{ block: number; from: number; to: number; age: number; range: Range | null; step: number }> = [];
  private budget = 0;
  private pace = 1;
  private left = 0;
  private leftAt = 0;
  private settled = false;
  private lastSpot: Omit<Spot, "clip"> | null = null;
  /** What each block's ink dries to. Asking takes a pass over the whole page's styles, so it is asked once a block. */
  private readonly own = new WeakMap<HTMLElement, string>();

  constructor(
    /** What the page is in; it wears the pen's name, so its rules reach nothing else. */
    readonly scope: HTMLElement,
    private readonly findPage: () => HTMLElement | null,
    public at: PenPlace = { block: 0, offset: 0 },
  ) {
    scope.dataset.pen = this.key;
    document.head.append(this.sheet);
    this.watcher = new MutationObserver(() => {
      this.stale = true;
      this.hide();
    });
    this.hide();
  }

  /** How far it is, for another pen to go on from. */
  mark(): PenPlace {
    return { ...this.at };
  }

  /** Where the next word goes, for the caret. */
  spot(): Omit<Spot, "clip"> | null {
    const block = this.current();
    if (!block) return null;
    const { offset } = this.at;
    const next = block.words.find((word) => word.from >= offset);
    const last = block.words.findLast((word) => word.to <= offset);
    // At the start of a line it waits there; along it, it is at the end of what is written. A line that isn't there yet is gone to once it is.
    const start = !last || (next && next.line !== last.line);
    const spot = (start && edgeOf(block, next, true)) || edgeOf(block, last, false);
    if (spot) return (this.lastSpot = spot);
    if (block.words.length && this.lastSpot?.on?.isConnected) return this.lastSpot;
    const own = block.element.getBoundingClientRect();
    return own.width ? { point: { x: own.left + Math.min(own.width / 2, 120), y: own.top + Math.min(own.height / 2, 40) }, size: 40, on: block.element } : null;
  }

  /** One frame of writing. True once all of it is on the page and dry. */
  write(frameMs: number): boolean {
    if (this.settled) return true;
    const fresh = this.stale;
    const page = this.current() ? this.page : null;
    if (!page) return false;
    if (fresh) this.hide();
    const motion = getSpectraMotionSnapshot();
    if (motion.disabled || document.visibilityState === "hidden") {
      this.toEnd();
      if (this.whole) this.finish();
      return this.whole;
    }
    const dt = Math.min(MAX_FRAME_MS, frameMs);
    this.measure(dt);
    this.budget = Math.min(this.budget + dt * this.pace, 260);
    let moved = false;
    for (let guard = 0; guard < 40; guard += 1) {
      const block = this.current();
      if (!block) break;
      const word = block.words.find((entry) => entry.from >= this.at.offset);
      if (word) {
        const cost = motion.reduced ? 8 : wordMs(word.text);
        if (this.budget < cost) break;
        this.budget -= cost;
        this.at = { block: this.at.block, offset: word.to };
        if (!motion.reduced && canInk()) this.wet.push({ block: this.at.block, from: word.from, to: word.to, age: 0, range: null, step: -1 });
        const next = block.words.find((entry) => entry.from >= word.to);
        if (next && next.line !== word.line) this.budget -= PLACE_MS / 2;
        moved = true;
        continue;
      }
      const blocks = this.blocks();
      if (this.at.block >= blocks.length - 1) {
        // All that is here is written: it goes on when more comes.
        this.budget = Math.min(this.budget, 0);
        if (this.whole && !this.wet.length) {
          this.finish();
          return true;
        }
        break;
      }
      if (this.budget < PLACE_MS) break;
      this.budget -= PLACE_MS;
      this.at = { block: this.at.block + 1, offset: 0 };
      this.stale = true;
      moved = true;
      const entered = this.current();
      this.hide();
      if (entered && !entered.words.length && !motion.reduced) {
        this.budget -= THING_MS;
        entered.element.animate?.([{ opacity: 0, transform: "translateY(8px) scale(.985)" }, { opacity: 1, transform: "none" }], { duration: THING_MS, easing: "cubic-bezier(.2,.8,.2,1)" });
      }
    }
    if (moved) this.hide();
    this.dry(dt);
    return false;
  }

  /** What is here already is on the page at once. */
  toEnd() {
    const last = this.blocks().length - 1;
    if (last < 0) return;
    this.at = { block: last, offset: 0 };
    this.stale = true;
    this.at.offset = this.current()?.length ?? 0;
    this.dropInk();
    this.hide();
  }

  /** The whole page is as it will stay. */
  finish() {
    this.settled = true;
    this.dropInk();
    if (this.wait) CSS.highlights.get(WAIT)?.delete(this.wait);
    this.wait = null;
    this.sheet.textContent = this.rules = "";
  }

  dispose() {
    this.finish();
    this.watcher.disconnect();
    this.sheet.remove();
    if (this.scope.dataset.pen === this.key) delete this.scope.dataset.pen;
  }

  private blocks(): HTMLElement[] {
    const page = this.findPage();
    if (page !== this.page) {
      this.watcher.disconnect();
      this.page = page;
      this.stale = true;
      if (page) this.watcher.observe(page, { childList: true, characterData: true, subtree: true });
    }
    return page ? ([...page.children] as HTMLElement[]).filter((child) => !child.matches(APART)) : [];
  }

  private current(): Block | null {
    if (!this.stale && this.read && this.readAt === this.at.block && this.read.element.isConnected) return this.read;
    const element = this.blocks()[this.at.block];
    this.stale = false;
    this.readAt = this.at.block;
    this.read = element ? readBlock(element) : null;
    for (const word of this.wet) if (word.block === this.at.block) this.lift(word);
    return this.read;
  }

  /** Keeps what is ahead unseen. Runs before the browser draws whatever just changed. */
  private hide() {
    if (this.settled) return;
    const block = this.current();
    const scope = `[data-pen="${this.key}"] .ProseMirror`;
    const page = this.page;
    if (!block || !page) return this.rule(`${scope} > * { visibility: hidden; }`);
    const rules = [`${scope}${wayTo(block.element, page)} ~ * { display: none !important; }`];
    // The last words of the one before are still drying.
    for (const element of [block.element.previousElementSibling, block.element]) if (element instanceof HTMLElement) rules.push(`${scope}${wayTo(element, page)} { ${this.dries(element)} }`);
    const { offset } = this.at;
    const word = block.words.findLast((entry) => entry.to <= offset) ?? block.words[0];
    const upcoming = block.words.find((entry) => entry.from >= offset);
    // The line being written: the next one's first word waits for its pause.
    const line = upcoming && (!word || offset === 0) ? upcoming.line : (word?.line ?? 0);
    for (let at: HTMLElement | null = block.lines[line] ?? null; at && at !== block.element && block.element.contains(at); at = at.parentElement) {
      if (!at.nextElementSibling || at.matches("td, th")) continue;
      const row = at.matches("tr, thead, tbody");
      rules.push(`${scope}${wayTo(at, page)} ~ *${row ? ", " + `${scope}${wayTo(at, page)} ~ * tr` : ""} { ${row ? "visibility: collapse" : "display: none"} !important; }`);
    }
    const written = rangeOf(block, 0, Math.max(offset, 0));
    if (written) {
      const unseen = [...block.element.querySelectorAll<HTMLElement>(DRAWN)].filter((element) => {
        const from = offsetOf(block, element);
        return from !== null && from >= offset;
      });
      if (unseen.length) rules.push(`${unseen.slice(0, 60).map((element) => `${scope}${wayTo(element, page)}`).join(", ")} { opacity: 0 !important; }`);
    }
    this.rule(rules.join("\n"));
    if (!canInk()) return;
    const waiting = highlight(WAIT);
    if (this.wait) waiting.delete(this.wait);
    this.wait = offset < block.length ? rangeOf(block, offset, block.length) : null;
    if (this.wait) waiting.add(this.wait);
  }

  private dries(element: HTMLElement): string {
    let own = this.own.get(element);
    if (own) return own;
    own = driesTo(element);
    // Without words there is nothing of its own to know yet.
    if (element.textContent?.trim()) this.own.set(element, own);
    return own;
  }

  private rule(rules: string) {
    if (rules === this.rules) return;
    this.rules = rules;
    this.sheet.textContent = rules;
  }

  /** The newest words dry, each on its own time. */
  private dry(dt: number) {
    if (!this.wet.length) return;
    const block = this.current();
    this.wet = this.wet.filter((word) => {
      word.age += dt;
      const step = Math.floor((word.age / INK_MS) * INK_STEPS);
      // In the block before this one the words stay where they were.
      const range = word.range ?? (block && word.block === this.at.block ? rangeOf(block, word.from, word.to) : null);
      if (step >= INK_STEPS || !range) {
        this.lift(word);
        return false;
      }
      if (step === word.step && word.range) return true;
      this.lift(word);
      word.step = step;
      word.range = range;
      highlight(ink(step)).add(range);
      return true;
    });
  }

  private lift(word: { range: Range | null; step: number }) {
    if (!canInk()) return;
    if (word.range) CSS.highlights.get(ink(word.step))?.delete(word.range);
    word.range = null;
  }

  private dropInk() {
    for (const word of this.wet) this.lift(word);
    this.wet = [];
  }

  /** How much is left to write, looked at now and then: a long text is written quicker, evenly. */
  private measure(dt: number) {
    this.leftAt -= dt;
    if (this.leftAt <= 0) {
      this.leftAt = 400;
      const block = this.current();
      const ahead = this.blocks().slice(this.at.block + 1);
      const here = block ? block.words.filter((word) => word.from >= this.at.offset).reduce((sum, word) => sum + wordMs(word.text), 0) : 0;
      this.left = here + ahead.reduce((sum, element) => sum + PLACE_MS + (element.textContent ?? "").length * 8.6, 0);
    }
    this.pace = easeHurry(this.pace, hurry(this.left, this.whole), dt);
  }
}

/** Where a word starts or ends on the page; null while it is not drawn. */
function edgeOf(block: Block, word: Word | undefined, start: boolean): Omit<Spot, "clip"> | null {
  if (!word) return null;
  // The space after it may hang over the end of the line, where it is nowhere.
  const end = word.from + word.text.trimEnd().length;
  const box = rangeOf(block, start ? word.from : end - 1, start ? word.from + 1 : end)?.getClientRects()[0];
  return box?.height ? { point: { x: start ? box.left : box.right, y: box.top + box.height / 2 }, height: Math.min(box.height, 44), on: block.element } : null;
}

/** Some of a block's text, by its letters. */
export function rangeOf(block: Block, from: number, to: number): Range | null {
  const spotAt = (offset: number, end: boolean) => {
    const found = end ? block.nodes.find((entry) => entry.from + entry.node.length >= offset) : block.nodes.findLast((entry) => entry.from <= offset);
    return found ? ([found.node, Math.max(0, Math.min(found.node.length, offset - found.from))] as const) : null;
  };
  const [start, stop] = [spotAt(from, false), spotAt(to, true)];
  if (!start || !stop) return null;
  const range = document.createRange();
  range.setStart(...start);
  range.setEnd(...stop);
  return range;
}

export function readBlock(element: HTMLElement): Block {
  const block: Block = { element, nodes: [], lines: [], words: [], length: 0 };
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let line: HTMLElement | null = null;
  let text = "";
  const close = () => {
    const start = block.length - text.length;
    for (const match of text.matchAll(/\S+\s*/g))
      block.words.push({ from: start + match.index, to: start + match.index + match[0].length, text: match[0], line: block.lines.length - 1 });
    text = "";
  };
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const parent = node.parentElement;
    if (!node.length || !parent || parent.closest(APART) || (parent.closest("[contenteditable='false']") && element.contains(parent.closest("[contenteditable='false']")))) continue;
    const owner = (parent.closest(LINES) as HTMLElement | null) ?? element;
    const own = element.contains(owner) ? owner : element;
    if (own !== line) {
      close();
      line = own;
      block.lines.push(own);
    }
    block.nodes.push({ node, from: block.length, line: block.lines.length - 1 });
    block.length += node.length;
    text += node.data;
  }
  close();
  return block;
}

/** The colour the words of an element have of their own, for the ink to dry to: a highlight can't tell. */
export function driesTo(element: HTMLElement): string {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let words = walker.nextNode();
  while (words && !words.textContent?.trim()) words = walker.nextNode();
  return `--hand-ink-on: ${getComputedStyle(words?.parentElement ?? element).color};`;
}

/** Where an element's own words start among the block's; null when it has none before the end. */
export function offsetOf(block: Block, element: HTMLElement): number | null {
  for (const { node, from } of block.nodes) {
    if (element.contains(node)) return from;
    if (element.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) return from;
  }
  return block.length ? block.length : null;
}
