"use client";

import { getSpectraMotionSnapshot } from "../motion/motion-level";
import { act } from "./acting";
import { canInk, driesTo, highlight, ink, INK_STEPS, offsetOf, rangeOf, readBlock, WAIT, wayTo, DRAWN, type Block } from "./pen";
import { scrollerOf, type Spot } from "./place";
import { easeHurry, hurry, INK_MS, MAX_FRAME_MS, PLACE_MS, THING_MS, wordMs } from "./writing-pace";

/*
 * Writes the kinds of artifact that are not one page of text: cards, questions,
 * slides, a sheet, a board. All of it is laid out from the start and keeps its
 * place; what has not been made yet is not seen. Things are made one at a time
 * in reading order: words are written, pictures and shapes grow in, cells fill
 * in. Someone watching sees Spectra turn to the next card or slide by pressing
 * it; for anyone else the page they are on is written and nothing is turned.
 */

type Layout = {
  /** What is made one after the other on a page. */
  things: string;
  /** Of those, what is made once the rest is there: a chart, an arrow between two notes. */
  last?: string;
  /** What turns to another of its pages, in order. */
  pages?: string;
};

const RAIL = ".spectra-item-rail-list > li";
const LAYOUTS: Record<string, Layout> = {
  flashcard_deck: { things: ".index-card-body, .index-card-note", pages: RAIL },
  quiz: {
    // Written with its answers for whoever edits it; as it is asked for someone who is to take it.
    things: ".quiz-prompt, .quiz-option, .quiz-pair :is(input, textarea), .quiz-answer-line, .quiz-rubric, .quiz-explanation, [data-question-card] > .mt-2, [data-question-card] > img, [data-question-card] > .mt-3 > *",
    pages: `${RAIL}, [data-quiz-pages] > button`,
  },
  presentation: { things: ".presentation-canvas[data-authoring] .presentation-object", pages: RAIL },
  sheets: { things: ".sheets-cell, .sheets-chart-object", last: ".sheets-chart-object" },
  whiteboard: { things: ".whiteboard-canvas:not([data-compact]) :is(.whiteboard-node, .whiteboard-edges > g)", last: "g" },
};
export const isBook = (type: string) => type in LAYOUTS;

/** A cell is filled in one go. */
const CELL_MS = 34;
/** A thing's frame is there a little before its words. */
const FRAME_MS = 180;
/** A page that does not open is passed over after this long. */
const OPEN_MS = 1_500;
const FRAMED = ".whiteboard-node, .presentation-object";

type Doing = {
  key: string;
  element: HTMLElement;
  how: "words" | "field" | "cell" | "drawn";
  block: Block | null;
  offset: number;
  /** For what is not written word by word: how far along it is. */
  age: number;
  ms: number;
};
/** The pages there are, in order; `item` is what stands for one in a list, when a list is there. */
type Page = { id: string; item: HTMLElement | null };
/** How far it has got: the pages that are done, and what is made of the one it is on. */
export type BookPlace = { page: string | null; turned: string[]; written: string[] };
type Turn = { page: string; state: "going" | "pressing" | "opening"; age: number };

const fieldOf = (element: HTMLElement) =>
  (element.matches("input, textarea") ? element : element.querySelector("textarea, input:not([type='checkbox'], [type='radio'])")) as HTMLInputElement | HTMLTextAreaElement | null;
const pageId = (item: HTMLElement, index: number) => item.dataset.studioItem ?? `page-${index}`;
/** Where there is no room for the list, the bar over the page steps through it: "Card: …, 2 of 5". */
const STEPS = ".spectra-workbar-item-selector";
const stepsOf = (root: ParentNode) => {
  const at = / (\d+) of (\d+)$/.exec(root.querySelector(`${STEPS} .spectra-workbar-item-trigger`)?.getAttribute("aria-label") ?? "");
  return at ? { open: Number(at[1]) - 1, count: Number(at[2]) } : null;
};
const stepOn = (root: ParentNode) => root.querySelector<HTMLElement>(`${STEPS} .spectra-workbar-step:last-of-type`);
const isOpen = (item: HTMLElement) => item.matches("[aria-current='true']") || Boolean(item.querySelector("[aria-current='true']"));

let made = 0;

export class Book {
  readonly key = `book-${(made += 1)}`;
  whole = false;
  /** Goes up each time it has somewhere else to be: the cursor gets there before anything is made. */
  leg = 0;
  private readonly sheet = document.createElement("style");
  private readonly watcher: MutationObserver;
  private readonly layout: Layout;
  private main: HTMLElement | null = null;
  private things: HTMLElement[] = [];
  private pages: Page[] = [];
  private page: string | null = null;
  private stale = true;
  private rules = "";
  private readonly written = new Set<string>();
  private readonly turned = new Set<string>();
  private doing: Doing | null = null;
  /** What was written here, with the colour its ink dries to. */
  private readonly inks = new Map<HTMLElement, string>();
  private turn: Turn | null = null;
  private wait: Range | null = null;
  private wet: Array<{ range: Range; age: number; step: number }> = [];
  private budget = 0;
  private pace = 1;
  private spent = 0;
  private settled = false;
  private lastSpot: Omit<Spot, "clip"> | null = null;

  constructor(
    readonly scope: HTMLElement,
    type: string,
    private readonly findMain: () => HTMLElement | null,
    private readonly by: { watched: () => boolean; press: () => Promise<void> },
    private from: BookPlace | null = null,
  ) {
    for (const id of from?.turned ?? []) this.turned.add(id);
    if (from && !from.page) for (const key of from.written) this.written.add(key);
    this.layout = LAYOUTS[type]!;
    scope.dataset.pen = this.key;
    document.head.append(this.sheet);
    this.watcher = new MutationObserver(() => {
      this.stale = true;
      this.look();
      this.hide();
    });
    // The editor may still be on its way: it is seen as it comes, before any of it is.
    this.watcher.observe(scope, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ["aria-current", "aria-label", "value"] });
    this.look();
    this.hide();
  }

  mark(): BookPlace {
    return { page: this.page, turned: [...this.turned], written: [...this.written] };
  }

  spot(): Omit<Spot, "clip"> | null {
    const spot = this.place();
    if (spot) this.lastSpot = spot;
    return spot ?? (this.lastSpot?.on?.isConnected ? this.lastSpot : null);
  }

  write(frameMs: number): boolean {
    if (this.settled) return true;
    this.look();
    if (!this.main) return false;
    const motion = getSpectraMotionSnapshot();
    if (motion.disabled || document.visibilityState === "hidden") {
      this.toEnd();
      if (this.whole) this.finish();
      return this.whole;
    }
    const dt = Math.min(MAX_FRAME_MS, frameMs);
    this.pace = easeHurry(this.pace, hurry(this.left(), this.whole), dt);
    if (this.turn) {
      this.turnOver(dt);
      this.dry(dt);
      return false;
    }
    this.budget = Math.min(this.budget + dt * this.pace, 260);
    if (this.doing) this.doing.age += dt;
    const { leg } = this;
    let moved = false;
    // It goes on from where the cursor is; somewhere else waits for the cursor.
    for (let guard = 0; guard < 60 && this.leg === leg && !this.turn; guard += 1) {
      if (!this.doing) {
        const next = this.next();
        if (!next) {
          this.budget = Math.min(this.budget, 0);
          if (this.nextPage()) break;
          if (this.whole && !this.wet.length) {
            this.finish();
            return true;
          }
          break;
        }
        const cost = this.how(next) === "cell" ? CELL_MS : PLACE_MS;
        if (this.budget < cost) break;
        this.pay(cost);
        this.begin(next, motion.reduced);
        moved = true;
        continue;
      }
      const { doing } = this;
      const word = doing.how === "words" ? doing.block!.words.find((entry) => entry.from >= doing.offset) : undefined;
      if (word) {
        const cost = motion.reduced ? 8 : wordMs(word.text);
        if (this.budget < cost) break;
        this.pay(cost);
        const range = motion.reduced || !canInk() ? null : rangeOf(doing.block!, word.from, word.to);
        if (range) this.wet.push({ range, age: 0, step: -1 });
        doing.offset = word.to;
        moved = true;
        continue;
      }
      if (this.budget < 0) break;
      // With nothing after it, the cursor stays behind its last word.
      this.lastSpot = this.place() ?? this.lastSpot;
      this.written.add(doing.key);
      this.doing = null;
      moved = true;
    }
    if (moved) this.hide();
    this.dry(dt);
    return false;
  }

  toEnd() {
    this.look();
    this.things.forEach((thing, index) => this.written.add(this.keyOf(thing, index)));
    for (const { id } of this.pages) this.turned.add(id);
    this.doing = null;
    this.turn = null;
    this.dropInk();
    this.hide();
  }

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

  private pay(ms: number) {
    this.budget -= ms;
    this.spent += ms;
  }

  /** What is on the page now. */
  private look() {
    const main = this.findMain();
    if (main !== this.main) {
      this.main = main;
      this.stale = true;
    }
    if (!main || !this.stale || this.settled) return;
    this.stale = false;
    const { things, last, pages } = this.layout;
    const found = [...main.querySelectorAll<HTMLElement>(things)].filter((thing) => !thing.parentElement?.closest(things));
    this.things = last ? [...found.filter((thing) => !thing.matches(last)), ...found.filter((thing) => thing.matches(last))] : found;
    const listed = pages ? [...main.querySelectorAll<HTMLElement>(pages)] : [];
    const steps = pages && !listed.length ? stepsOf(this.scope) : null;
    this.pages = steps ? Array.from({ length: steps.count }, (_, index) => ({ id: `page-${index}`, item: null })) : listed.map((item, index) => ({ id: pageId(item, index), item }));
    const page = this.pages[steps ? steps.open : listed.findIndex(isOpen)]?.id ?? null;
    if (page !== this.page) {
      this.page = page;
      this.written.clear();
      this.inks.clear();
      this.doing = null;
      if (page && page === this.from?.page) for (const key of this.from.written) this.written.add(key);
      this.from = null;
      if (page && this.turned.has(page)) this.things.forEach((thing, index) => this.written.add(this.keyOf(thing, index)));
    }
    const { doing } = this;
    if (!doing) return;
    // The editor drew it again: the same thing, by its place.
    const again = this.things.find((thing, index) => this.keyOf(thing, index) === doing.key);
    if (!again) this.doing = null;
    else if (again !== doing.element || doing.how === "words") Object.assign(doing, { element: again, block: doing.how === "words" ? readBlock(again) : null });
  }

  private keyOf(thing: HTMLElement, index: number) {
    return thing.dataset.address ?? String(index);
  }

  private how(thing: HTMLElement): Doing["how"] {
    if (thing.dataset.address) return "cell";
    if (this.layout.last && thing.matches(this.layout.last)) return "drawn";
    if (fieldOf(thing)?.value.trim()) return "field";
    return thing.textContent?.trim() ? "words" : "drawn";
  }

  private next(): HTMLElement | null {
    for (const [index, thing] of this.things.entries()) {
      const key = this.keyOf(thing, index);
      if (this.written.has(key)) continue;
      const empty = !thing.textContent?.trim() && !fieldOf(thing)?.value.trim();
      if (!empty || thing.matches(`${FRAMED}, img, g`) || thing.querySelector("img, svg, canvas")) return thing;
      this.written.add(key);
    }
    return null;
  }

  private begin(element: HTMLElement, reduced: boolean) {
    const how = this.how(element);
    const key = this.keyOf(element, this.things.indexOf(element));
    const doing: Doing = { key, element, how, block: how === "words" ? readBlock(element) : null, offset: 0, age: 0, ms: THING_MS };
    this.doing = doing;
    if (how === "words") this.inks.set(element, driesTo(element));
    if (how !== "cell") this.leg += 1;
    if (reduced) return;
    if (how === "field") {
      const field = fieldOf(element)!;
      doing.ms = (field.value.match(/\S+\s*/g) ?? []).reduce((sum, word) => sum + wordMs(word), 0) / this.pace;
      field.animate?.([{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0 0 0)" }], { duration: doing.ms, easing: "linear" });
      this.pay(doing.ms * this.pace);
    } else if (how === "cell") {
      element.firstElementChild?.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: "ease-out" });
    } else if (element.matches("g")) {
      this.pay(THING_MS / 2);
      for (const line of element.querySelectorAll("line")) {
        const length = line.getTotalLength();
        line.animate?.([{ strokeDasharray: `${length}`, strokeDashoffset: length }, { strokeDasharray: `${length}`, strokeDashoffset: 0 }], { duration: THING_MS, easing: "cubic-bezier(.4,0,.2,1)" });
      }
      for (const rest of element.querySelectorAll("path, text")) rest.animate?.([{ opacity: 0 }, { opacity: 0, offset: 0.7 }, { opacity: 1 }], { duration: THING_MS });
    } else if (how === "drawn" || element.matches(FRAMED)) {
      this.pay(how === "drawn" ? THING_MS * 0.7 : FRAME_MS);
      // `scale` on its own: the thing's own transform is where it is turned.
      element.animate?.([{ opacity: 0, scale: "0.96" }, { opacity: 1, scale: "1" }], { duration: how === "drawn" ? THING_MS : FRAME_MS * 1.6, easing: "cubic-bezier(.2,.8,.2,1)" });
    }
  }

  /** This page is done: on to the next one, for someone watching. */
  private nextPage(): boolean {
    if (this.page) {
      if (!this.turned.has(this.page)) {
        this.turned.add(this.page);
        const item = this.pages.find(({ id }) => id === this.page)?.item;
        if (this.by.watched()) for (const part of item?.firstElementChild?.children ?? []) part.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: "ease-out" });
        this.hide();
      }
    }
    if (!this.by.watched()) return false;
    const next = this.pages.find(({ id }) => !this.turned.has(id));
    if (!next) return false;
    this.turn = { page: next.id, state: "going", age: 0 };
    this.leg += 1;
    this.hide();
    return true;
  }

  private turnOver(dt: number) {
    const turn = this.turn!;
    turn.age += dt;
    if (turn.state === "going") {
      turn.state = "pressing";
      void this.by.press().then(() => {
        const item = this.turner(turn.page);
        turn.state = "opening";
        turn.age = 0;
        const target = item?.matches("li") ? item.querySelector<HTMLElement>("[role='button']") : item;
        if (this.turn === turn && !this.settled) act(() => target?.click());
      });
      return;
    }
    if (turn.state !== "opening") return;
    if (this.page !== turn.page && turn.age < OPEN_MS) return;
    if (this.page !== turn.page) this.turned.add(turn.page);
    this.turn = null;
    this.budget = 0;
    this.hide();
  }

  /** What is pressed to get to a page. */
  private turner(page: string) {
    return this.pages.find(({ id }) => id === page)?.item ?? stepOn(this.scope);
  }

  private place(): Omit<Spot, "clip"> | null {
    if (this.turn) {
      const item = this.turner(this.turn.page);
      const box = item?.getBoundingClientRect();
      return box?.width ? { point: { x: box.left + Math.min(box.width * 0.6, 120), y: box.top + box.height * 0.55 }, size: Math.min(box.width, box.height), on: item ?? undefined } : null;
    }
    const { doing } = this;
    const element = doing?.element ?? this.next();
    if (!element) return null;
    const box = element.getBoundingClientRect();
    if (!box.width && !box.height) return null;
    const how = doing?.how ?? this.how(element);
    if (how === "words") {
      const block = doing?.block ?? readBlock(element);
      const offset = doing?.offset ?? 0;
      const next = block.words.find((word) => word.from >= offset);
      const last = block.words.findLast((word) => word.to <= offset);
      const start = !last || (next && next.line !== last.line);
      const word = start ? next : last;
      const at = word && rangeOf(block, start ? word.from : Math.max(word.from, word.to - 1), start ? word.from + 1 : word.to)?.getClientRects()[0];
      if (at?.height) return { point: { x: start ? at.left : at.right, y: at.top + at.height / 2 }, height: Math.min(at.height, 44), on: element };
    }
    const done = doing ? Math.min(1, doing.age / doing.ms) : 0;
    if (how === "field") {
      const field = fieldOf(element)!.getBoundingClientRect();
      const height = Math.min(field.height, 22);
      return { point: { x: field.left + 8 + (field.width - 16) * done, y: field.top + Math.min(field.height / 2, 18) }, height, on: element };
    }
    if (how === "cell") {
      const words = element.firstElementChild?.getBoundingClientRect();
      // Along a row the sheet stays where it is: only its rows move it on.
      const edge = (scrollerOf(element)?.getBoundingClientRect().right ?? Number.POSITIVE_INFINITY) - 64;
      return { point: { x: Math.min(words?.right ?? box.right, box.right, edge), y: box.top + box.height / 2 }, height: Math.min(box.height, 20), on: element };
    }
    // Drawn from its corner to the far one, as a hand sizes it.
    return { point: { x: box.left + box.width * (0.2 + 0.75 * done), y: box.top + box.height * (0.2 + 0.75 * done) }, size: 40, on: element };
  }

  private left(): number {
    const ahead = this.things.reduce((sum, thing, index) => {
      if (this.written.has(this.keyOf(thing, index))) return sum;
      return sum + (thing.dataset.address ? (thing.textContent ? CELL_MS : 0) : PLACE_MS + (thing.textContent?.length ?? 0) * 8.6);
    }, 0);
    if (!this.by.watched()) return ahead;
    const pages = this.pages.filter(({ id }) => !this.turned.has(id) && id !== this.page).length;
    return ahead + pages * (this.turned.size ? this.spent / this.turned.size : 900);
  }

  /** Keeps what is not made yet unseen. Its place is kept, so nothing moves as it comes. */
  private hide() {
    const { main, doing } = this;
    if (this.settled || !main) return;
    const way = (element: Element) => `[data-pen="${this.key}"]${wayTo(element, this.scope)}`;
    const rules: string[] = [];
    const ahead = this.things.filter((thing, index) => {
      const key = this.keyOf(thing, index);
      return !this.written.has(key) && key !== doing?.key;
    });
    const cells = ahead.filter((thing) => thing.dataset.address && thing.textContent);
    const others = ahead.filter((thing) => !thing.dataset.address);
    if (cells.length) rules.push(`${cells.map(way).join(", ")} { background-color: transparent !important; & > * { visibility: hidden !important; } }`);
    if (others.length) rules.push(`${others.map(way).join(", ")} { &, & * { visibility: hidden !important; } }`);
    // The pages after this one come up in the list as Spectra gets to them.
    if (this.by.watched()) {
      if (this.page && !this.turned.has(this.page)) rules.push(`[data-pen="${this.key}"] ${STEPS} .spectra-workbar-item-label { opacity: 0 !important; }`);
      for (const { id, item } of this.pages) {
        if (this.turned.has(id) || !item) continue;
        const here = id === this.page || id === this.turn?.page;
        rules.push(item.matches("li") ? `${way(item)} { ${here ? "& > * > * { opacity: 0 !important; }" : "display: none !important;"} }` : here ? "" : `${way(item)} { visibility: hidden !important; }`);
      }
    }
    for (const [thing, colour] of this.inks) if (thing.isConnected) rules.push(`${way(thing)} { ${colour} }`);
    const block = doing?.how === "words" ? doing.block : null;
    if (doing && block) {
      const upcoming = block.words.find((word) => word.from >= doing.offset);
      const last = block.words.findLast((word) => word.to <= doing.offset);
      const line = last?.line ?? upcoming?.line ?? 0;
      const lines = block.lines.slice(line + 1).filter((entry) => entry !== doing.element && !entry.contains(block.lines[line] ?? null))
        // A point of a list comes with its bullet.
        .map((entry) => (entry.parentElement?.matches("li") && entry.parentElement.firstElementChild === entry ? entry.parentElement : entry));
      const drawn = [...doing.element.querySelectorAll<HTMLElement>(DRAWN)].filter((entry) => {
        // Something editable around the words is the page they are on, not a thing among them.
        if (!entry.textContent || entry.contains(block.lines[line] ?? null)) return false;
        return (offsetOf(block, entry) ?? 0) >= doing.offset;
      });
      if (lines.length) rules.push(`${lines.map(way).join(", ")} { visibility: hidden !important; }`);
      if (drawn.length) rules.push(`${drawn.slice(0, 60).map(way).join(", ")} { opacity: 0 !important; }`);
    }
    const text = rules.join("\n");
    if (text !== this.rules) this.sheet.textContent = this.rules = text;
    if (!canInk()) return;
    const waiting = highlight(WAIT);
    if (this.wait) waiting.delete(this.wait);
    this.wait = doing && block && doing.offset < block.length ? rangeOf(block, doing.offset, block.length) : null;
    if (this.wait) waiting.add(this.wait);
  }

  private dry(dt: number) {
    this.wet = this.wet.filter((word) => {
      word.age += dt;
      const step = Math.floor((word.age / INK_MS) * INK_STEPS);
      if (step === word.step) return true;
      if (word.step >= 0) CSS.highlights.get(ink(word.step))?.delete(word.range);
      if (step >= INK_STEPS) return false;
      word.step = step;
      highlight(ink(step)).add(word.range);
      return true;
    });
  }

  private dropInk() {
    for (const word of this.wet) if (word.step >= 0) CSS.highlights.get(ink(word.step))?.delete(word.range);
    this.wet = [];
  }
}

/** Turns the saved editor to the page the written one is on. True once it is there. */
export function samePage(from: HTMLElement, to: HTMLElement): boolean {
  const all = `${RAIL}, [data-quiz-pages] > button`;
  const at = [...from.querySelectorAll<HTMLElement>(all)].findIndex(isOpen);
  const [want, has] = [stepsOf(from), stepsOf(to)];
  if (at < 0 && want && has && has.count === want.count) {
    // One step each time it is asked, until it is there.
    if (has.open < want.open) act(() => stepOn(to)?.click());
    return has.open >= want.open;
  }
  const item = to.querySelectorAll<HTMLElement>(all)[at];
  if (!item || isOpen(item)) return at < 0 && !want ? true : Boolean(item);
  act(() => (item.matches("li") ? item.querySelector<HTMLElement>("[role='button']") : item)?.click());
  return false;
}
