import { shine, dim, HUE } from "../../spectra/light/light";
import { arrive, clamp, glide, leave, level, linear, mix, pose, seg, settle, track, writer, type Write } from "./engine";
import type { Playhead } from "../live/playhead";
import { BURST_SECONDS, drawBurst } from "@/features/spectra/work-units/finish/burst";
import { FINISHED, linesFor, OPENS, scrollTo, storyAt } from "./script";
import { clearer, type Subject } from "./subjects";

/*
 * The choreography. One object, the sleeve that holds a piece of work, is on the
 * stage from the first beat to the last; its papers leave it, become the thing
 * being worked on, and go back. Two more sleeves wait beside it at the start
 * and the end, and any of them can be taken to the front. `compose` reads the stage once per size and returns
 * `play(p)`, which places everything for that point of the story. Times in
 * here are the story's own, in beats (script.ts).
 */

type Pose = { x: number; y: number; s: number; r: number; rx: number; ry: number };
const REST: Pose = { x: 0, y: 0, s: 1, r: 0, rx: 0, ry: 0 };
type Point = { x: number; y: number };

/** The seal is pressed on at this point of the story. */
const SEALED = 24.2;
/** How far out the papers of the next one already stand when it reaches the front. */
export const HALF_OUT = 0.42;
/** When the task card turns over: from, edge on, done. */
const TURN = [0.1, 0.36, 0.72] as const;
const ARTICLE = 1;
const DOC = 2;
const BOARD = 3;
/** The two ends of the light each subject stands in: its sleeve's colours. */
const SLEEVE_HUES: Record<Subject["id"], [number, number]> = {
  economics: [HUE.blue, HUE.violet],
  biology: [HUE.green, HUE.blue],
  history: [HUE.red, HUE.orange],
};

/** Every size the wide and the narrow stage differ in, in stage units. */
const WIDE = {
  design: [1440, 860] as const,
  sleeve: { w: 620, h: 400, front: 104 },
  doc: { w: 1180, h: 980, page: 760, card: 860, window: 860, lead: 236, word: 190 },
  board: { w: 1040, h: 890, top: 150 },
  slots: [
    { x: -178, y: -112, s: 0.28, r: -2.6 },
    { x: -92, y: -134, s: 0.28, r: -1.2 },
    { x: 2, y: -160, s: 0.268, r: 0.7 },
    { x: 100, y: -158, s: 0.2, r: -1 },
    { x: 180, y: -118, s: 0.28, r: 2.2 },
  ],
  hero: { x: 300, y: 196, s: 0.74, r: 0, rx: 4, ry: -4 },
  /** The two that wait stand behind it, to its left and right, turned to it. */
  others: [{ x: 6, y: 214, s: 0.42, r: -1, ry: 24 }, { x: 594, y: 214, s: 0.42, r: 1, ry: -24 }] as Partial<Pose>[],
  /** Its papers standing out of it like a hand of cards: how far apart, how high, how big. */
  bloom: { gap: 116, y: -62, dip: 15, turn: 6.5, s: 0.335, doc: 0.34, board: 0.262 },
  away: { x: 0, y: 610, s: 0.95 },
  near: { x: 300, y: 40, s: 1.08 },
  corner: { x: -551, y: 262, s: 0.34 },
  fan: { gap: 264, y: 54, s: 0.325, doc: 0.298, board: 0.24, label: 218 },
  window: { x: 184, y: 88, s: 0.8 },
  aside: -150,
  /** And beside the comments. */
  byComments: -203,
  article: { x: 506, y: 66, s: 0.42, r: 2.5 },
  diagram: { x: 200, y: 30, s: 0.76 },
  mb: { x: 0, y: 152, s: 0.82 },
  mbAside: { x: -256, y: 152, s: 0.67 },
  task: { x: 424, y: 90, s: 1 },
  week: { x: 176, y: 44 },
  reader: { x: -522, y: 232, s: 1 },
  row: { cols: 4, x: 294, y: 0, top: 128, s: 1.02 },
  maker: { x: 184, y: 30, s: 1.12 },
  made: { x: 184, y: 96, s: 1.34 },
  finish: { x: 0, y: 132, s: 0.9 },
  beside: [{ x: -520, y: 96, s: 0.5, r: -2 }, { x: 520, y: 96, s: 0.5, r: 2 }] as Partial<Pose>[],
  shelf: { ours: { x: 0, y: 128, s: 0.56 }, others: [{ x: -424, y: 120, s: 0.68, r: -1 }, { x: 424, y: 120, s: 0.68, r: 1 }] as Partial<Pose>[] },
  notes: { x: 512, y: [22, 186] as [number, number] },
};
type Plan = typeof WIDE;
const NARROW: Plan = {
  design: [390, 760] as unknown as Plan["design"],
  sleeve: { w: 330, h: 258, front: 66 },
  doc: { w: 366, h: 690, page: 366, card: 366, window: 520, lead: 126, word: 92 },
  board: { w: 360, h: 416, top: 86 },
  slots: [
    { x: -92, y: -78, s: 0.3, r: -2.6 },
    { x: -47, y: -90, s: 0.3, r: -1.2 },
    { x: 1, y: -98, s: 0.31, r: 0.7 },
    { x: 53, y: -104, s: 0.3, r: -1 },
    { x: 93, y: -82, s: 0.3, r: 2.2 },
  ],
  hero: { x: 0, y: 208, s: 0.8, r: 0, rx: 4, ry: -4 },
  others: [],
  bloom: { gap: 58, y: 40, dip: 9, turn: 6, s: 0.36, doc: 0.36, board: 0.34 },
  away: { x: 0, y: 560, s: 0.95 },
  near: { x: 0, y: 92, s: 1.04 },
  corner: { x: 0, y: 590, s: 0.8 },
  fan: { gap: 236, y: 50, s: 0.6, doc: 0.6, board: 0.6, label: 226 },
  window: { x: 0, y: 160, s: 0.98 },
  aside: 0,
  byComments: 0,
  article: { x: 12, y: 300, s: 0.86, r: 1.6 },
  diagram: { x: 0, y: 84, s: 1 },
  mb: { x: 203, y: 69, s: 0.62 },
  mbAside: { x: 203, y: 69, s: 0.62 },
  task: { x: 0, y: 150, s: 0.8 },
  week: { x: 0, y: 66 },
  reader: { x: 0, y: 130, s: 1 },
  row: { cols: 2, x: 180, y: 262, top: 0, s: 0.64 },
  maker: { x: 0, y: 60, s: 1 },
  made: { x: 0, y: 40, s: 1.05 },
  finish: { x: 0, y: 80, s: 0.98 },
  beside: [],
  shelf: { ours: { x: 0, y: 0, s: 0.4 }, others: [] },
  notes: { x: 30, y: [140, 250] },
};

/** A phone's plan for its own height: the words are at the top, so the scenes hang from there. */
function fitted(tall: number, across: number): Plan {
  const up = -tall / 2;
  const foot = tall / 2;
  const rows = clamp(tall - 496, 176, 258);
  // The other two wait behind the first where there is room for them; the switch at the foot does the same.
  const room = tall >= 760;
  const sleeve = room ? clamp((tall - 500) / 420, 0.7, 0.86) : clamp((tall - 380) / 410, 0.7, 0.98);
  const front = foot - 58 - 129 * sleeve;
  const pair = clamp((tall - 190) / 1000, 0.5, 0.68);
  const low = foot - 24 - 129 * pair;
  return {
    ...NARROW,
    hero: { ...NARROW.hero, s: sleeve, y: front },
    bloom: { ...NARROW.bloom, y: front - 150 * sleeve },
    others: [-1, 1].map((side) => (across > 500 ? { x: side * (across / 2 - 92), y: front + 10, s: 0.5, ry: side * -20 } : room ? { x: side * 150, y: front - 16, s: 0.5, ry: side * -24 } : { x: side * 120, y: foot + 260, s: 0.46 })),
    finish: { ...NARROW.finish, y: up + 430 },
    beside: [-1, 1].map((side) => ({ x: side * 330, y: up + 430, s: 0.5 })),
    shelf: {
      ours: { x: 0, y: up + 232, s: 0.4 },
      others: [{ x: -54, y: low - 258 * pair - 58, s: pair, r: -1.5 }, { x: 54, y: low, s: pair, r: 1.5 }],
    },
    fan: { ...NARROW.fan, y: Math.min(up + 472, foot - 262) },
    mb: { ...NARROW.mb, y: up + 474 },
    mbAside: { ...NARROW.mb, y: up + 474 },
    task: { ...NARROW.task, y: Math.min(up + 572, foot - 176) },
    week: { ...NARROW.week, y: Math.min(up + 488, foot - 240) },
    row: { ...NARROW.row, top: up + 404 + rows / 2, y: rows },
    maker: { ...NARROW.maker, y: up + 436 },
    made: { ...NARROW.made, y: up + 545 },
  };
}

/** Taking one of the others to the front: which, how far, and whether the first is finished. */
export type Shift = { at: number; k: number; end: boolean };
/** The front page while it is looked at: how far its papers stand out, 0 to 1, and the seconds it has been there. */
export type Show = { bloom: number; seconds: number };

export type Stage = {
  root: HTMLElement;
  world: HTMLElement;
  /** The two works that wait, and whether each has been finished. */
  others: { node: HTMLElement; done: boolean; id: Subject["id"] }[];

  subject: Subject;
  /** How far the draft's edits are, for the editor it is open in. */
  head: Playhead;
};

const rotate = (x: number, y: number, degrees: number): Point => {
  const a = (degrees * Math.PI) / 180;
  return { x: x * Math.cos(a) - y * Math.sin(a), y: x * Math.sin(a) + y * Math.cos(a) };
};

/** Where an element's middle lies inside a body, by layout (transforms do not count), from the body's middle. */
function middle(node: HTMLElement | null, body: HTMLElement): Point & { w: number; h: number } {
  if (!node) return { x: 0, y: 0, w: 0, h: 0 };
  let x = 0;
  let y = 0;
  let step: HTMLElement | null = node;
  while (step && step !== body) {
    x += step.offsetLeft;
    y += step.offsetTop;
    step = step.offsetParent as HTMLElement | null;
  }
  return { x: x + node.offsetWidth / 2 - body.offsetWidth / 2, y: y + node.offsetHeight / 2 - body.offsetHeight / 2, w: node.offsetWidth, h: node.offsetHeight };
}

/** How far down `node` starts inside `body`, by layout. */
function from(node: HTMLElement, body: HTMLElement) {
  let y = 0;
  let step: HTMLElement | null = node;
  while (step && step !== body) {
    y += step.offsetTop;
    step = step.offsetParent as HTMLElement | null;
  }
  return y;
}

/** The parts of a sleeve, the one worked on and the ones that wait. */
const partsOf = (body: ParentNode) => {
  const one = <T extends HTMLElement>(selector: string) => body.querySelector<T>(selector)!;
  const front = one("[data-body=front]");
  return {
    back: one("[data-body=back]"),
    front,
    flap: one("[data-body=flap]"),
    sheets: [0, 1, 2, 3, 4].map((index) => one(`[data-sheet="${index}"]`)),
    says: [...front.querySelectorAll<HTMLElement>("[data-says]")],
    words: [...front.querySelectorAll<HTMLElement>(".wk-sleeve-words, .wk-sleeve-says")],
    due: front.querySelector<HTMLElement>('[data-k="due"]')!,
    go: front.querySelector<HTMLElement>('[data-k="press-continue"]')!,
  };
};
type Parts = ReturnType<typeof partsOf>;

export function compose({ root, world, subject, others, head }: Stage) {
  const W = root.clientWidth;
  const H = root.clientHeight;
  const narrow = W < 900 && W / H < 1.05;
  const u = narrow ? Math.min(W / 390, H / 700, 1.5) : clamp(Math.min(W / WIDE.design[0], H / WIDE.design[1]), 0.5, 1.5);
  const P: Plan = narrow ? fitted(H / u, W / u) : WIDE;
  root.dataset.narrow = narrow ? "true" : "false";
  root.style.setProperty("--u", String(u));
  const page = root.closest<HTMLElement>(".wk-root");
  page?.style.setProperty("--u", String(u));
  page?.style.setProperty("--edge", `${Math.max(narrow ? 20 : 28, W / 2 - 656 * u)}px`);

  const write: Write = writer();
  const one = <T extends HTMLElement>(selector: string, from: ParentNode = world) => from.querySelector<T>(selector);
  const all = <T extends HTMLElement>(selector: string, from: ParentNode = world) => [...from.querySelectorAll<T>(selector)];
  const mark = (name: string, from: ParentNode = world) => all(`[data-k="${name}"]`, from);

  const sleeve = partsOf(world);
  const { sheets } = sleeve;
  const waiting = others.map((other) => ({ ...other, parts: partsOf(other.node), press: other.node.querySelector<HTMLElement>(".wk-take")! }));
  const labels = all("[data-label]");
  const doc = sheets[DOC]!;
  const mat = one("[data-k=mat]", doc)!;
  const views = { spectra: one("[data-view=spectra]", doc)!, word: one("[data-view=word]", doc)! };
  const pages = all("[data-k=page]", doc);
  const chromes = all(".wk-chrome-wrap", doc);
  const seam = one("[data-k=seam]", doc)!;
  const typed = mark("typed", doc);
  const found = mark("found", doc);
  const wordText = mark("word", doc);
  const openings = mark("opening", doc);
  const live = one("[data-k=live]", doc)!;
  const caret = mark("caret-b", doc);
  const figures = mark("figure", doc);
  const glow = one("[data-k=glow]")!;
  const topDoc = one("[data-k=doc-top]", doc)!;
  const lines = linesFor(subject);
  const captions = lines.map((line) => one(`[data-line="${line.id}"]`, root)!);
  const captionWords = captions.map((caption) => all("span[data-word]", caption));
  const hero = one("[data-k=hero]", root)!;
  const heroFoot = one("[data-k=hero-foot]", root)!;
  const lightOther = page?.querySelector<HTMLElement>("[data-k=light-other]");
  const managebac = one("[data-k=mb]")!;
  const task = one("[data-k=task]")!;
  const taskCard = one(".wk-task", task)!;
  const ticket = one("[data-k=ticket]")!;
  const row = one("[data-k=mb-row]", managebac)!;
  const boardTop = one(".wk-board-top")!;
  const board = one(".wk-board")!;
  const feet = all(".wk-foot-wrap", doc);
  const week = one("[data-k=week]")!;
  const weekDays = all("[data-week-row]", week);
  const weekWork = all("[data-week-work]", week);
  const weekBusy = all("[data-week-busy]", week);
  const island = one("[data-k=island]")!;
  const islandText = one("[data-k=island-text]")!;
  const call = one("[data-k=call]")!;
  const callText = one("[data-k=call-text]")!;
  const quote = one("[data-k=quote]")!;
  const key = mark("key")[0]!;
  const hands = Object.fromEntries(all("[data-hand]").map((node) => [node.dataset.hand!, node]));
  const reviews = all("[data-k=review]");
  const scan = mark("scan", doc)[0]!;
  const agents = ["reader", "quiz", "planner", "examiner"].map((name) => one(`[data-agent=${name}]`)!);
  const made = one("[data-agent=made]")!;
  const maker = one("[data-k=maker]")!;
  const makerTold = one("[data-k=made-told]", maker)!;
  const makerGo = one("[data-k=made-go]", maker)!;
  const makerCaret = mark("caret-m", maker);
  const chips = all("[data-k=made-chip]", maker);
  const files = all("[data-k=made-file]");
  const drawn = (name: string) => mark(`fill-${name}`)[0]!;
  const figureParts = {
    names: drawn("names"), dotA: drawn("dot-a"), arrives: drawn("arrives"), arrived: drawn("arrived"),
    dotB: drawn("dot-b"), guides: drawn("guides"), first: drawn("first"), second: drawn("second"),
  };
  const arrivesBy = drawn("arrives").dataset.how;
  const notes = { you: one("[data-k=label-you]")!, leo: one("[data-k=label-leo]")! };

  ticket.style.width = `${row.offsetWidth}px`;
  ticket.style.marginLeft = `${row.offsetWidth / -2}px`;

  // Everything below is in stage units; `u` turns them into pixels as they are written.
  const top = -H / 2 / u;
  const bottom = H / 2 / u;
  const corner = narrow ? { ...P.corner, y: bottom + 190 } : { ...P.corner, y: Math.min(P.corner.y, bottom - 150) };
  const away = { ...P.away, y: bottom + (narrow ? 250 : 330) };
  const windowTop = narrow ? top + 228 : 0;
  const win = narrow ? { ...P.window, y: windowTop + (P.doc.h / 2) * P.window.s } : P.window;
  const D = P.doc;
  const halfCard = (D.w - D.card) / 2;
  // The editor's page is where the paper is: how far down its window that is, is the app's to say.
  const sheetIn = one(".document-page", live);
  const editable = Boolean(sheetIn);
  const studio = one(".wk-live-studio", live);
  const lead = sheetIn && studio ? from(sheetIn, studio) * (D.w / (studio.offsetWidth || D.w)) : D.lead;

  const S = track<Pose>(REST, [
    [-3, P.hero],
    [-2.85, P.hero],
    [-2.1, { ...away, y: away.y + 340, r: 0, rx: 0, ry: 0 }],
    [-0.2, {}],
    [0.35, { ...away }],
    [2.2, away],
    [3.0, { ...P.near }],
    [3.72, { ...P.near }],
    [4.4, corner],
    [14.9, corner],
    [15.35, away],
    [19.55, away],
    [20.1, corner],
    [22.35, corner],
    [22.86, { ...P.finish }],
    [24.85, { ...P.finish }],
    [FINISHED, P.shelf.ours],
  ]);

  // Where the other two are: beside the first, away while it is worked on, in for the end.
  const waits = [0, 1].map((index) => {
    const hero = P.others[index]!;
    return track<Pose>({ ...REST, ...hero }, [
      [-2.94 + index * 0.05, {}],
      [-2.3 + index * 0.05, { y: away.y + 340, r: 0 }],
      [22.3, { ...REST, ...P.beside[index]!, y: away.y + 340 }],
      [24.5 + index * 0.06, {}],
      [24.92 + index * 0.06, { ...REST, ...P.beside[index]! }],
      [FINISHED, { ...P.shelf.others[index]! }],
    ]);
  });

  const flap = level([[23.66, 0], [24.08, 1, glide]]);
  const halo = level([[-3, 0.24], [-2.7, 0.24], [-2.2, 0], [23.9, 0], [24.2, 0.55, arrive], [24.8, 0.2], [FINISHED, 0]]);
  const heldUp = level([[-3, 1], [-2.5, 0], [2.6, 0], [3.0, 1], [3.7, 1], [4.0, 0], [22.6, 0], [22.95, 1], [24.7, 1], [25.1, 0]]);
  const boardLit = level([[11.8, 0], [12.3, 0.4], [14.35, 0.4], [14.8, 0]]);
  const open = level([[3.98, 0], [4.5, 1], [7.0, 1], [7.38, 0], [9.28, 0], [9.8, 1], [11.38, 1], [11.7, 0], [14.32, 0], [14.5, 1], [17.42, 1], [17.75, 0]]);
  const wipe = level([[9.95, 0], [10.4, 1, glide], [10.98, 1], [11.34, 0, glide]]);
  const aside = level([[5.35, 0], [5.85, 1], [6.85, 1], [7.2, 0]]);

  // Finished: they all come out, go once round the sleeve, and drop in one after another.
  const round = (index: number): [number, number][] => [[22.5 + index * 0.045, 0], [22.84 + index * 0.045, 1], [23.24 + index * 0.05, 1], [23.5 + index * 0.05, 0]];
  const orbit = (index: number, t: number, s: Pose): Pose & { near: number } => {
    const angle = (index / 5) * Math.PI * 2 + seg(t, 22.5, 23.7, (k) => k * (2 - k * 0.7)) * 7.4;
    const near = Math.sin(angle);
    const size = s.s / P.finish.s;
    return {
      x: s.x + Math.cos(angle) * (narrow ? 148 : 452) * size,
      y: s.y + ((narrow ? -46 : -40) + near * (narrow ? 44 : 78)) * size,
      s: (index === BOARD ? 0.21 : index === DOC ? 0.265 : 0.27) * (1 + 0.26 * near) * size * (narrow ? 1.5 : 1),
      r: Math.cos(angle) * 7,
      rx: 0,
      ry: Math.cos(angle) * -26,
      near,
    };
  };

  // When each sheet is out of the sleeve, and where it is while it is.
  const outs = [
    // It comes in as the task from ManageBac, not out of the sleeve.
    level([[-0.02, 0], [-0.01, 1], [2.24, 1], [2.86, 0], ...round(0)]),
    // On a narrow stage it covers the page, so it leaves as soon as the answer is found.
    level([[0.27, 0], [0.97, 1], [2.28, 1], [2.9, 0], [5.45, 0], [6.0, 1], ...(narrow ? [[6.2, 1], [6.5, 0]] : [[6.8, 1], [7.25, 0]]) as [number, number][], ...round(1)]),
    level([[0.32, 0], [1.02, 1], [2.32, 1], [2.94, 0], [3.7, 0], [4.4, 1], [7.05, 1], [7.65, 0], [9.0, 0], [9.6, 1], [11.4, 1], [11.95, 0], [14.3, 0], [14.9, 1], [17.4, 1], [18.0, 0], ...round(2)]),
    level([[0.37, 0], [1.07, 1], [2.36, 1], [2.98, 0], [11.55, 0], [12.2, 1], [18.2, 1], [18.21, 0], ...round(3)]),
    level([[0.42, 0], [1.12, 1], [2.4, 1], [3.02, 0], ...round(4)]),
  ];
  // The sheet is as wide as the card it takes over from.
  const cardWidth = (task.offsetWidth || (narrow ? 390 : 430)) * P.task.s;
  const cardScale = cardWidth / (sheets[0]!.offsetWidth || 760);
  const free: Array<(t: number) => Pose> = [0, 1, 2, 3, 4].map((index) => {
    const fanned = (t: number): Pose => {
      const pan = narrow ? mix(0, 4, seg(t, 1.12, 2.2, (k) => k)) : 2;
      const focus = Math.max(0, 1 - Math.abs(mix(-0.4, 4.4, clamp((t - 1.1) / 1.1)) - index) / 0.9);
      const lift = narrow ? 0 : glide(clamp(focus)) * 16;
      const spot = { ...REST, x: (index - pan) * P.fan.gap, y: P.fan.y - lift, s: (index === BOARD ? P.fan.board : index === DOC ? P.fan.doc : P.fan.s) * (1 + (narrow ? 0 : 0.05 * glide(clamp(focus)))), r: (index - 2) * 0.7 };
      if (index) return spot;
      const k = seg(t, 0.02, 0.8);
      return { ...spot, x: mix(P.task.x, spot.x, k), y: mix(P.task.y, spot.y, k) - Math.sin(k * Math.PI) * 26, s: mix(cardScale, spot.s, k), r: spot.r * k };
    };
    const later = track<Pose>(REST, index === DOC
      ? [[3, { ...win }]]
      : index === ARTICLE
        ? [[3, narrow ? { ...P.article, y: bottom - 118 } : { ...P.article }]]
        : [[3, { ...P.diagram }]]);
    return (t) => (t < 3 ? fanned(t) : later(t));
  });
  const landing = level([[14.62, 0], [15.12, 1]]);

  const answer = middle(found[0] ?? null, doc);
  const keyAt = middle(key, sheets[ARTICLE]!);
  const goAt = middle(sleeve.go, sleeve.front);
  const boardLabel = { you: middle(notes.you, sheets[BOARD]!), leo: middle(notes.leo, sheets[BOARD]!) };
  const rowAt = middle(row, managebac);
  const chipsAt = chips.map((chip) => middle(chip, maker));
  const continueAt = middle(makerGo, maker);
  const workSpots = weekWork.map((block) => middle(block, week));
  const frontDrop = P.sleeve.front / 2;
  /** Where the place left for the diagram is in the open window, once the editor has made it. */
  let plate: { x: number; y: number; w: number; down: number } | null = null;
  let slid = 0;
  /**
   * The editor's own page, moved with the paper. It holds the whole editor, so
   * it is moved itself: a variable above it would restyle everything in it.
   */
  let editorPage = one(".document-page", live);
  const grown = Number.parseFloat(getComputedStyle(live).getPropertyValue("--grown")) || 1;
  const moveEditor = (x: number, y: number) => {
    if (!editorPage?.isConnected) editorPage = one(".document-page", live);
    write(editorPage, "translate", `${(x / grown).toFixed(2)}px ${(y / grown).toFixed(2)}px`);
  };
  const findPlate = () => {
    // A picture with a source: the editor puts empty ones of its own between things.
    const picture = live.querySelector<HTMLElement>(".ProseMirror img[src]");
    const page = live.querySelector<HTMLElement>(".document-page");
    if (!picture || !page || !picture.offsetWidth) return;
    const window = live.getBoundingClientRect();
    const box = picture.getBoundingClientRect();
    const k = D.w / window.width;
    const y = (box.top + box.height / 2 - window.top) * k - slid;
    const down = Math.min(0, (narrow ? 528 : 806) - y - (box.height * k) / 2);
    plate = { x: (box.left + box.width / 2 - window.left) * k - D.w / 2, y: y - D.h / 2, w: box.width * k, down };
  };

  const on = (body: Pose, local: Point): Point => {
    const turned = rotate(local.x * body.s, local.y * body.s, body.r);
    return { x: body.x + turned.x, y: body.y + turned.y };
  };
  const near = P.near as Pose & typeof P.near;
  const onNear = (local: Point) => on({ ...REST, ...near }, { x: local.x, y: local.y + frontDrop });
  const diagramAt = (local: Point) => on({ ...REST, ...P.diagram }, local);

  type Hand = Point & { o: number; p: number };
  const still: Hand = { x: 0, y: 0, o: 0, p: 0 };
  const go = onNear(goAt);
  const buyers = diagramAt(boardLabel.you);
  const sellers = diagramAt(boardLabel.leo);
  // Each writes from the side of the board that is nearer.
  const leoSide = sellers.x > P.diagram.x ? -1 : 1;
  const aside2 = narrow ? 62 : 104;
  const onMaker = (local: Point) => on({ ...REST, ...P.maker }, local);
  const confirm = onMaker(continueAt);
  const foundAt = on({ ...REST, ...win }, { x: (narrow ? -40 : answer.x - 40) + P.aside, y: answer.y + lead });
  const keyOut = on(free[ARTICLE]!(6), keyAt);
  const handTracks: Record<string, (t: number) => Hand> = {
    you: track<Hand>(still, [
      [3.12, { x: go.x + 220, y: go.y + 190, o: 0 }], [3.2, { o: 1 }], [3.52, { x: go.x + 34, y: go.y + 8 }], [3.6, { p: 1 }, linear], [3.68, { p: 0 }, linear], [3.8, { o: 1 }], [3.95, { o: 0 }],
      [13.3, { x: buyers.x + 260, y: buyers.y - 210, o: 0 }], [13.42, { o: 1 }], [13.75, { x: buyers.x + aside2, y: buyers.y + 12 }], [14.25, { x: buyers.x + aside2 + 40, y: buyers.y - 6 }], [14.4, { o: 0 }],
      [21.05, { x: confirm.x + 210, y: confirm.y + 190, o: 0 }], [21.15, { o: 1 }], [21.46, { x: confirm.x + 24, y: confirm.y + 8 }], [21.54, { p: 1 }, linear], [21.62, { p: 0 }, linear], [21.75, { o: 1 }], [21.9, { o: 0 }],
    ]),
    leo: track<Hand>(still, [
      [12.5, { x: sellers.x + leoSide * (narrow ? 90 : 380), y: sellers.y + 240, o: 0 }], [12.62, { o: 1 }], [13.2, { x: sellers.x + leoSide * (narrow ? 60 : 290), y: sellers.y + 120 }], [13.92, { x: sellers.x + leoSide * aside2, y: sellers.y + 16 }], [14.25, { x: sellers.x + leoSide * (aside2 + 60), y: sellers.y + 46 }], [14.4, { o: 0 }],
    ]),
    spectra: track<Hand>(still, [
      [5.9, { x: keyOut.x + 120, y: keyOut.y + 150, o: 0 }], [6.0, { o: 1 }], [6.2, { x: keyOut.x + 30, y: keyOut.y + 14 }], [6.44, { x: foundAt.x + (narrow ? 0 : 60), y: foundAt.y + 22, o: 1 }], [6.52, { o: 0 }],
    ]),
  };

  // The light behind it all: its two colours take turns.
  const other = level([[-2.9, 0], [-2.1, 1], [2.3, 1], [3.0, 0], [7.0, 0], [7.8, 1], [9.1, 1], [9.8, 0], [17.4, 0], [18.1, 1], [19.5, 1], [20.2, 0], [22.4, 0], [23.1, 1]]);
  const lit = new Map<string, number>();
  const light = (id: string, strength: number, source: Parameters<typeof shine>[1]) => {
    const was = lit.get(id) ?? 0;
    const next = Math.round(strength * 25) / 25;
    if (was === next) return;
    lit.set(id, next);
    if (next <= 0) dim(id, 260);
    else shine(id, { ...source, strength: next, ease: 160 });
  };

  // The burst, on a canvas over the stage: once the seal is on, it goes at its own speed.
  const canvas = one<HTMLCanvasElement>("[data-k=burst]", root)!;
  const sealedAt = scrollTo(SEALED);
  let last = Number.POSITIVE_INFINITY;
  let burstAt = 0;
  let bursting = 0;
  let sealSpot = { x: 0, y: 0, s: 1 };
  const colours = [getComputedStyle(world).getPropertyValue("--wk-a").trim(), getComputedStyle(world).getPropertyValue("--wk-b").trim()];
  function celebrate() {
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(W * ratio);
    canvas.height = Math.round(H * ratio);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    canvas.style.visibility = "visible";
    burstAt = performance.now();
    const burst = (now: number) => {
      const seconds = Math.max(0.001, (now - burstAt) / 1000);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, W, H);
      if (!burstAt || seconds > BURST_SECONDS) return void (canvas.style.visibility = "hidden");
      drawBurst(ctx, { x: W / 2 + sealSpot.x * u, y: H / 2 + sealSpot.y * u, size: (narrow ? 0.72 : 1.5) * u, colours, slips: narrow ? 24 : 38 }, seconds);
      bursting = requestAnimationFrame(burst);
    };
    cancelAnimationFrame(bursting);
    bursting = requestAnimationFrame(burst);
  }

  /** A stretch of text, as far as it has been written. */
  const upTo = (text: string, k: number) => text.slice(0, Math.round(text.length * clamp(k)));

  /** Where a sleeve's paper stands in it. */
  const slotted = (s: Pose, index: number, { f = 0, holding = 0, lean = { x: 0, y: 0 }, high = 0 }): Pose => {
    const slot = P.slots[index]!;
    // As the pointer comes near, they stand a little further out.
    const reachOut = (index === BOARD ? 10 : 16) * holding * clamp(lean.x * 1.4) * (1 - f);
    // The papers stand behind the front, so they shift against it as it turns.
    const depth = (index === DOC ? 7 : 13) * holding;
    const spot = on(s, { x: slot.x - lean.x * depth, y: slot.y + f * P.sleeve.h * 0.34 - reachOut - lean.y * depth * 0.5 - high });
    return { ...REST, x: spot.x, y: spot.y, s: slot.s * s.s, r: slot.r + s.r, rx: s.rx, ry: s.ry };
  };

  /** On the front page: held out of the sleeve like a hand of cards, never quite still. */
  const fannedOut = (s: Pose, index: number, bloom: number, seconds: number, lean: Point, inside: Pose): Pose => {
    const a = index - 2;
    const k = clamp(bloom * 1.32 - Math.abs(a) * 0.16);
    if (k <= 0) return inside;
    const up = settle(k);
    const across = glide(k);
    const { gap, y, dip, turn } = P.bloom;
    const sway = Math.sin(seconds * 1.25 + index * 1.3);
    const depth = 9 + Math.abs(a) * 7;
    return {
      x: mix(inside.x, s.x + a * gap - lean.x * depth, across),
      y: mix(inside.y, y + (s.y - P.hero.y) + a * a * dip - lean.y * depth * 0.6 + sway * 5, up),
      s: mix(inside.s, (index === BOARD ? P.bloom.board : index === DOC ? P.bloom.doc : P.bloom.s) * (s.s / P.hero.s), across),
      r: mix(inside.r, a * turn + sway * 0.8, across),
      rx: inside.rx,
      ry: mix(inside.ry, a * -7 + lean.x * 9, across),
    };
  };
  /** Round a ring: from the side to the front it comes nearer before it comes across, and the other way on the way back. */
  const ring = (from: Pose, to: Pose, k: number, coming: boolean): Pose => {
    const first = Math.sin((k * Math.PI) / 2);
    const then = 1 - Math.cos((k * Math.PI) / 2);
    const across = coming ? then : first;
    const nearer = coming ? first : then;
    return { x: mix(from.x, to.x, across), y: mix(from.y, to.y, nearer), s: mix(from.s, to.s, nearer), r: mix(from.r, to.r, k), rx: mix(from.rx, to.rx, k), ry: mix(from.ry, to.ry, k) + Math.sin(k * Math.PI) * (to.x > from.x ? 16 : -16) };
  };
  /** And the one that goes from side to side, behind the others. */
  const behind = (from: Pose, to: Pose, k: number): Pose => {
    const far = Math.sin(k * Math.PI);
    return { ...from, x: mix(from.x, to.x, k), y: mix(from.y, to.y, k) - far * 46, s: mix(from.s, to.s, k) * (1 - far * 0.22), ry: mix(from.ry, to.ry, k) };
  };

  /** A sleeve itself: its back, its front, the flap that closes it, and what it says. */
  function dress(body: Parts, s: Pose, { f, seal, speaking, room }: { f: number; seal: number; speaking: "start" | "next" | "done"; room: number }) {
    const at = pose(s.x * u, s.y * u, s.s * u, s.r, s.rx, s.ry);
    write(body.back, "transform", at);
    write(body.front, "transform", at);
    write(body.flap, "transform", at);
    write(body.flap, "--fold", f.toFixed(4));
    // Behind the papers until it comes over the top.
    write(body.flap, "z-index", f > 0.72 ? "24" : "8");
    write(body.flap, "--seal", seal.toFixed(3));
    for (const line of body.says) write(line, "data-on", line.dataset.says === speaking ? "true" : "");
    write(body.go, "opacity", speaking === "done" ? "0" : "1");
    write(body.due, "opacity", speaking === "done" ? "0" : "1");
    // As the flap comes down the name makes room for it.
    for (const part of body.words) write(part, "translate", `0 ${(room * P.sleeve.h * 0.3).toFixed(1)}px`);
  }

  const between = (from: Pose, to: Pose, k: number, rise: number): Pose => ({
    x: mix(from.x, to.x, k), y: mix(from.y, to.y, k) - Math.sin(k * Math.PI) * rise, s: mix(from.s, to.s, k) + Math.sin(k * Math.PI) * rise * 0.0009,
    r: mix(from.r, to.r, k), rx: mix(from.rx, to.rx, k), ry: mix(from.ry, to.ry, k),
  });

  function play(p: number, intro = 1, lean: Point = { x: 0, y: 0 }, shift: Shift | null = null, show: Show = { bloom: 0, seconds: 0 }) {
    const t = storyAt(p);
    if (last < SEALED && t >= SEALED && last > 23) celebrate();
    else if (t < SEALED - 0.05) burstAt = 0;
    last = t;
    const bloom = show.bloom * (1 - seg(t, OPENS + 0.02, -2.62));
    const turning = shift && !shift.end ? shift : null;
    let s = { ...S(t) };
    const swap = shift ? glide(clamp(shift.k)) : 0;
    // It arrives once, as the page opens; and while it is held up it turns a little toward the pointer.
    const come = seg(intro, 0, 0.5, arrive);
    s.y += (1 - come) * 260;
    s.rx += (1 - come) * 18;
    const holding = heldUp(t) * (1 - swap);
    if (turning) s = ring(s, { ...REST, ...P.others[1 - turning.at]! }, swap, false);
    else if (shift) s = between(s, { ...REST, ...P.others[shift.at]! }, swap, narrow ? -30 : -70);
    s.ry += lean.x * 7 * holding;
    s.rx -= lean.y * 5 * holding;
    write(world, "opacity", seg(intro, 0, 0.18, linear).toFixed(3));

    // The two that wait. One of them can be taken to the front, and the first goes to where it was.
    waiting.forEach((other, index) => {
      const chosen = shift?.at === index;
      const here = waits[index]!(t);
      const late = seg(intro, 0.34 + index * 0.1, 0.76 + index * 0.1, settle);
      let at: Pose = { ...here, y: here.y + (1 - late) * 700 };
      if (turning) at = chosen ? ring(at, P.hero as Pose, swap, true) : behind(at, { ...REST, ...P.others[1 - index]! }, swap);
      else if (shift) at = between(at, chosen ? (P.hero as Pose) : { ...REST, ...P.others[index]! }, swap, chosen ? 70 : 0);
      const held = chosen ? swap : 0;
      at.ry += lean.x * 7 * held;
      at.rx -= lean.y * 5 * held;
      const seen = shift !== null || t < -2.1 || t > 22.32;
      write(other.node, "visibility", seen ? "visible" : "hidden");
      if (!seen) return;
      write(other.node, "opacity", seg(intro, 0.36, 0.5, linear).toFixed(3));
      write(other.node, "z-index", chosen && swap > (shift?.end ? 0.04 : 0.4) ? "3" : "1");
      const closed = other.done ? (chosen ? 1 - seg(swap, 0.1, 0.7) : 1) : 0;
      dress(other.parts, at, { f: closed, seal: closed > 0.98 ? 1 : 0, speaking: closed > 0.5 ? "done" : "start", room: closed });
      other.parts.sheets.forEach((sheet, place) => {
        let paper = slotted(at, place, { f: closed, holding: held, lean });
        // Its papers begin to stand out before it is quite there, and go on from there as the first.
        if (chosen && !shift.end) paper = fannedOut(at, place, HALF_OUT - (1 - shift.k) * 0.95, 0, lean, paper);
        write(sheet, "transform", pose(paper.x * u, paper.y * u, paper.s * u, paper.r, paper.rx, paper.ry));
      });
      write(other.press, "transform", pose(at.x * u, at.y * u, at.s * u, at.r));
      write(other.press, "visibility", shift || (t > -2.6 && t < 24.9) ? "hidden" : "visible");
    });

    // The sleeve that is worked on.
    const f = flap(t);
    // It is held up for the seal, gives under it, and rocks until it is still.
    const after = t > SEALED ? (p - sealedAt) * 0.56 : -1;
    const hit = after > 0 ? Math.exp(-after * 6) * Math.cos(after * 17) : 0;
    const rock = after > 0 ? Math.exp(-after * 3) * Math.sin(after * 11.5) * (1 - seg(t, 24.85, 25.1)) : 0;
    s.s *= 1 + 0.05 * seg(t, 23.66, 24.1) * (1 - seg(t, 24.4, 24.85)) - 0.085 * hit;
    s.rx += 9 * seg(t, 23.66, 24.1) * (1 - seg(t, SEALED, 24.5)) + rock * 9;
    s.ry += rock * 15;
    dress(sleeve, s, { f, seal: Math.pow(seg(t, 24.08, SEALED, linear), 2), speaking: t < 2.7 ? "start" : t < 23.9 ? "next" : "done", room: seg(t, 23.7, 24.0) });
    light("wk-sleeve", halo(t) * (1 - swap) * seg(intro, 0.35, 0.9, linear), { el: sleeve.front, hues: SLEEVE_HUES[subject.id], flow: 0.5, rx: (narrow ? 60 : 130) * u, ry: (narrow ? 60 : 120) * u, halo: { radius: 22 } });

    write(sleeve.go, "scale", String(1 - 0.05 * bump(t, 3.62, 0.08)));
    write(sleeve.go, "--ring", bumpOut(t, 3.6, 4.0).toFixed(3));
    sealSpot = { ...on(s, { x: 0, y: narrow ? -7 : -14 }), s: s.s };
    write(sleeve.front, "--shine", seg(t, 24.34, 24.85).toFixed(3));
    // Light comes up out of it while its papers stand out, and while they go round it.
    const lightUp = Math.max(bloom * seg(intro, 0.4, 0.9) * (1 - swap), seg(t, 22.5, 22.9) * (1 - seg(t, 23.4, 23.8)));
    write(glow, "opacity", lightUp.toFixed(3));
    write(glow, "transform", pose(s.x * u, s.y * u, s.s * u, s.r));

    // Its papers.
    let drafted: Pose = REST;
    for (let index = 0; index < 5; index += 1) {
      const sheet = sheets[index]!;
      const slot = P.slots[index]!;
      const inside = fannedOut(s, index, bloom, show.seconds, lean, slotted(s, index, { f, holding, lean }));
      if (intro < 1) {
        // The page opens on work that is all over the place, and it comes together.
        const k = seg(intro, index * 0.05, 0.66 + index * 0.05, arrive);
        const angle = index * 1.31 + 0.5 + (1 - k) * 3.4;
        const far = (1 - k) * (narrow ? 420 : 900);
        inside.x += Math.cos(angle) * far;
        inside.y += Math.sin(angle) * far * 0.7;
        inside.r += (1 - k) * (index % 2 ? 150 : -150);
        inside.s *= 1 + (1 - k) * 0.7;
      }
      const o = outs[index]!(t);
      let at = inside;
      if (o > 0) {
        const goal = t > 22.4 ? orbit(index, t, s) : free[index]!(t);
        const clear = on(s, { x: slot.x * 0.92, y: slot.y - P.sleeve.h * 0.62 });
        const rise = glide(clamp(o / 0.52));
        const turn = glide(clamp((o - 0.26) / 0.74));
        at = {
          x: mix(mix(inside.x, clear.x, rise), goal.x, turn),
          y: mix(mix(inside.y, clear.y, rise), goal.y, turn),
          s: mix(inside.s, goal.s, glide(clamp((o - 0.18) / 0.82))),
          r: mix(inside.r, goal.r, turn),
          rx: mix(inside.rx, goal.rx, turn),
          ry: mix(inside.ry, goal.ry, turn),
        };
      }
      if (index === DOC) drafted = at;
      if (index === BOARD) {
        const l = t < 18.1 ? landing(t) : 0;
        if (l > 0) {
          // The finished diagram goes into the essay, at the place left for it.
          if (t < 17.42) findPlate();
          const page = drafted;
          const fit = plate ?? { x: P.aside, y: 200, w: D.page * 0.7, down: 0 };
          const small = (page.s * fit.w) / P.board.w;
          const home = on(page, { x: fit.x, y: fit.y + fit.down - (P.board.top / 2) * (fit.w / P.board.w) });
          at = { ...REST, x: mix(at.x, home.x, l), y: mix(at.y, home.y, l) - Math.sin(l * Math.PI) * 30, s: mix(at.s, small, l), r: Math.sin(l * Math.PI) * -2 };
        }
        write(sheet, "opacity", t > 18.3 ? "1" : (1 - seg(t, 17.42, 17.6)).toFixed(3));
        const alone = t > 18.3 ? 1 : 0;
        write(sheet, "--sheet-edge", Math.max(alone, 1 - seg(t, 14.72, 15.02)).toFixed(3));
        write(boardTop, "opacity", Math.max(alone, 1 - seg(t, 14.6, 14.85)).toFixed(3));
      }
      // The task card turns over, and its other side is the instructions.
      if (index === 0) {
        write(sheet, "opacity", t < -1.5 || t >= TURN[1] ? "1" : "0");
        if (t > 0 && t < TURN[2]) at.ry = -90 * (1 - seg(t, TURN[1], TURN[2]));
      }
      write(sheet, "transform", pose(at.x * u, at.y * u, at.s * u, at.r, at.rx, at.ry));
      const passing = t > 22.4 && o > 0.55 ? (orbit(index, t, s).near > 0 ? 27 : 9) : 0;
      write(sheet, "z-index", String(passing ? passing : t > 22.4 ? 12 + (2 - Math.abs(index - 2)) : o > 0.3 ? (index === ARTICLE && t > 5 ? 36 : index === BOARD && t > 14 ? 38 : 30 + (2 - Math.abs(index - 2))) : 12 + (2 - Math.abs(index - 2))));
      // Its shadow is painted again for every step, so it takes few of them.
      write(index === DOC ? mat : sheet, "--lift", (Math.round(o * 20) / 20).toFixed(2));
      const label = labels[index];
      if (label) {
        const shown = seg(t, 0.95 + index * 0.13, 1.15 + index * 0.13) * (1 - seg(t, 2.18, 2.36));
        const goal = free[index]!(Math.min(t, 2.6));
        write(label, "transform", pose(goal.x * u, (P.fan.y + P.fan.label) * u, u));
        write(label, "opacity", shown.toFixed(3));
      }
    }
    light("wk-board", boardLit(t), { el: sheets[BOARD], hues: SLEEVE_HUES[subject.id], flow: 0.5, rx: (narrow ? 60 : 150) * u, ry: (narrow ? 60 : 130) * u, halo: { radius: 16 } });

    // The page opens into an editor: the sheet stays, the window appears around it.
    const w = open(t);
    const across = halfCard * (1 - w);
    const under = (D.h - D.window) * w;
    const round = 16;
    const seamAt = wipe(t);
    write(mat, "left", `${across}px`);
    write(mat, "right", `${across}px`);
    write(mat, "bottom", `${under}px`);
    write(mat, "border-radius", `${round}px`);
    write(views.spectra, "clip-path", `inset(0 ${across}px ${under}px ${across}px round ${round}px)`);
    write(views.word, "clip-path", `inset(0 ${across}px ${under}px ${mix(D.w, across, seamAt)}px round ${round}px)`);
    write(views.word, "visibility", seamAt > 0 ? "visible" : "hidden");
    write(seam, "transform", `translateX(${mix(D.w, 0, seamAt).toFixed(1)}px)`);
    write(seam, "opacity", (Math.sin(clamp(seamAt) * Math.PI) > 0.02 ? 1 : 0).toFixed(0));
    write(seam, "height", `${D.h - under}px`);
    // Spectra's own header is always on it; Word's comes down as its window opens.
    write(topDoc, "left", `${across}px`);
    write(topDoc, "right", `${across}px`);
    for (const chrome of chromes) write(chrome, "transform", `translateY(${(-(1 - w) * 105).toFixed(2)}%)`);
    for (const foot of feet) write(foot, "transform", `translateY(${((1 - w) * 150).toFixed(2)}%)`);
    for (const foot of feet) write(foot, "opacity", w > 0.2 ? "1" : "0");
    const slide = narrow ? seg(t, 5.3, 5.8) * (1 - seg(t, 6.85, 7.05)) * -92 : 0;
    const lower = narrow ? seg(t, 9.6, 10) * (1 - seg(t, 11.4, 11.7)) * -44 : 0;
    // The agent's scene is lower down the page, where the diagram goes.
    slid = (plate?.down ?? 0) * seg(t, 14.3, 14.75) * Number(t < 18);
    const down = slide + lower;
    for (const sheet of pages) write(sheet, "transform", `translate3d(${(aside(t) * P.aside).toFixed(2)}px, ${((sheet === pages[0] ? lead : D.word) + down).toFixed(2)}px, 0)`);
    // The editor itself takes over from its picture once the window is nearly open.
    moveEditor(aside(t) * P.aside + P.byComments * seg(t, 14.3, 14.75) * Number(t < 18), down + slid);
    write(live, "opacity", (editable ? seg(w, 0.62, 0.94, linear) : 0).toFixed(3));
    write(live, "visibility", w > 0.6 ? "visible" : "hidden");

    // What is written in it.
    const firstTyped = upTo(subject.draft.typed, (t - 4.5) / 0.42);
    const foundText = upTo(subject.draft.found, (t - 6.52) / 0.14);
    const wordTyped = t < 6.6 ? "" : subject.draft.own + upTo(subject.draft.word, (t - 10.4) / 0.5);
    const opening = t < 6.8 ? subject.draft.opening : clearer(subject);
    for (const node of openings) write(node, "text", opening);
    const seen = (t > 4.5 && t < 6.86) || (t > 16.05 && t < 17.4);
    write(root, "data-live", seen ? "true" : "");
    head.set({ typed: clamp((t - 4.52) / 0.4), found: clamp((t - 6.53) / 0.27), word: t > 10.95, live: seen, review: t > 12.3 && t < 18.2, remarks: t < 16.42 ? 0 : t < 16.95 ? 1 : 2, reading: t < 16.1 ? 0 : t < 16.68 ? 1 : 2 });
    for (const node of typed) write(node, "text", firstTyped);
    for (const node of found) write(node, "text", foundText);
    for (const node of wordText) write(node, "text", wordTyped);
    const writingB = t > 10.34 && t < 11;
    for (const node of caret) write(node, "opacity", writingB ? "1" : "0");
    for (const node of figures) write(node, "opacity", t >= 15.1 ? "1" : "0");

    // The question, and the answer coming from the article.
    const asked = seg(t, 4.92, 5.14, settle) * (1 - seg(t, 6.86, 7.02, leave));
    write(island, "transform", `translate3d(calc(-50% + ${(aside(t) * P.aside).toFixed(1)}px), ${((1 - asked) * 220).toFixed(2)}px, 0) scale(${mix(0.9, 1, clamp(asked)).toFixed(4)})`);
    write(island, "opacity", clamp(asked * 1.6).toFixed(3));
    write(islandText, "text", t < 5.56 ? upTo(subject.question, (t - 5.12) / 0.34) : t < 6.2 ? "Looking in your files…" : subject.answer);
    write(island, "data-busy", t > 5.56 && t < 6.2 ? "true" : "");
    // Later the same field calls the agent.
    const called = seg(t, 15.4, 15.56, settle) * (1 - seg(t, 15.98, 16.12, leave));
    write(call, "transform", pose(win.x * u, (win.y + ((narrow ? 440 : 748) - D.h / 2 + (1 - called) * 160) * win.s) * u, win.s * u * mix(0.9, 1, clamp(called))));
    write(call, "opacity", clamp(called * 1.6).toFixed(3));
    write(callText, "text", upTo("Check my draft before I hand it in.", (t - 15.55) / 0.27));
    write(key, "--on", seg(t, 6.0, 6.22).toFixed(3));
    const carry = seg(t, 6.24, 6.46);
    const carried = Math.min(seg(t, 6.2, 6.26), 1 - seg(t, 6.44, 6.52));
    write(quote, "transform", pose(mix(keyOut.x, foundAt.x, carry) * u, (mix(keyOut.y, foundAt.y, carry) - Math.sin(carry * Math.PI) * 60) * u, u * mix(1, 0.92, carry), Math.sin(carry * Math.PI) * -3));
    write(quote, "opacity", clamp(carried).toFixed(3));

    // The week.
    const shownWeek = seg(t, 7.2, 7.85) * (1 - seg(t, 8.95, 9.35));
    write(week, "visibility", shownWeek > 0.001 ? "visible" : "hidden");
    if (shownWeek > 0.001) {
      const gone = seg(t, 8.95, 9.35);
      write(week, "transform", pose(P.week.x * u, (P.week.y + (narrow ? gone * 60 : (1 - seg(t, 7.2, 7.85)) * 60 - gone * 40)) * u, u, 0, (1 - shownWeek) * 14, 0));
      write(week, "opacity", shownWeek.toFixed(3));
      weekDays.forEach((row, index) => write(row, "opacity", seg(t, 7.45 + index * 0.05, 7.75 + index * 0.05).toFixed(3)));
      weekBusy.forEach((block, index) => write(block, "scale", `1 ${seg(t, 7.6 + index * 0.025, 7.85 + index * 0.025, arrive).toFixed(3)}`));
      const home = narrow ? { x: 0, y: bottom + 40 } : corner;
      weekWork.forEach((block, index) => {
        const k = seg(t, 7.98 + index * 0.2, 8.4 + index * 0.2);
        const spot = workSpots[index]!;
        const fromX = home.x - P.week.x - spot.x;
        const fromY = home.y - 60 - P.week.y - spot.y;
        write(block, "transform", `translate3d(${(fromX * (1 - k)).toFixed(1)}px, ${(fromY * (1 - k) - Math.sin(k * Math.PI) * 90).toFixed(1)}px, 0) rotate(${(Math.sin(k * Math.PI) * -7).toFixed(2)}deg) scale(${mix(0.4, 1, k).toFixed(3)})`);
        write(block, "opacity", clamp(k * 6).toFixed(3));
        write(block, "--landed", seg(t, 8.34 + index * 0.2, 8.6 + index * 0.2, arrive).toFixed(3));
      });
    }

    // The figure: what is there, the line that arrives, and the two areas they name.
    write(figureParts.names, "opacity", seg(t, 12.5, 12.8).toFixed(3));
    write(figureParts.dotA, "scale", seg(t, 12.75, 12.92, settle).toFixed(3));
    const arriving = seg(t, 13.02, 13.42);
    if (arrivesBy === "draw") write(figureParts.arrives, "--left", (1 - arriving).toFixed(3));
    else write(figureParts.arrives, "transform", `translateY(${(180 * (1 - arriving)).toFixed(1)}px)`);
    write(figureParts.arrives, "opacity", clamp(arriving * 5).toFixed(3));
    write(figureParts.arrived, "opacity", seg(t, 13.34, 13.5).toFixed(3));
    write(figureParts.dotB, "scale", seg(t, 13.36, 13.5, settle).toFixed(3));
    write(figureParts.guides, "opacity", seg(t, 13.4, 13.56).toFixed(3));
    write(figureParts.first, "scale", `1 ${seg(t, 13.46, 13.72).toFixed(3)}`);
    write(figureParts.second, "scale", `1 ${seg(t, 13.6, 13.84).toFixed(3)}`);
    label(notes.you, subject.board.you.text, (t - 13.76) / 0.18);
    label(notes.leo, subject.board.leo.text, (t - 13.93) / 0.18);

    // An agent comes to the draft, reads down it, and says what to fix.
    const reading = seg(t, 16.05, 16.5, (k) => k);
    write(scan, "transform", `translateY(${(reading * (D.window - 150)).toFixed(1)}px)`);
    write(scan, "opacity", (Math.min(1, reading * 8) * (1 - seg(t, 16.44, 16.56))).toFixed(3));
    write(board, "--read", (seg(t, 16.95, 17.1) * (1 - seg(t, 17.35, 17.5))).toFixed(3));
    write(agents[0]!, "data-working", t > 15.85 && t < 17.4 ? "true" : "");
    // On a phone there is no room for the comments pane, so they come up from below.
    reviews.forEach((review, index) => {
      const k = narrow ? seg(t, 16.38 + index * 0.52, 16.62 + index * 0.52) * (1 - seg(t, 17.35, 17.6)) : 0;
      write(review, "transform", pose((P.notes.x + (1 - k) * 50) * u, (bottom - (index ? 126 : 256)) * u, u, (1 - k) * 3));
      write(review, "opacity", k.toFixed(3));
    });

    // It takes its place beside the others, each with a piece of its work.
    const leaving = seg(t, 19.45, 19.95);
    agents.forEach((agent, index) => {
      const { cols, x, y, top: rowTop, s: size } = P.row;
      const rows = agents.length / cols;
      const place = { x: ((index % cols) - (cols - 1) / 2) * x, y: rowTop + (Math.floor(index / cols) - (rows - 1) / 2) * y };
      const k = index ? seg(t, 17.72 + index * 0.12, 18.32 + index * 0.12, settle) : seg(t, 17.5, 18.15);
      const from = index ? { x: place.x + (narrow ? 0 : 160), y: bottom + 260, s: size } : { ...P.reader, y: P.reader.y + (narrow ? seg(t, 15.42, 15.66) * 900 : 0) };
      const first = index ? 1 : seg(t, 14.95, 15.4, settle);
      const out = leaving * (index % 2 ? 1 : 1.16);
      write(agent, "transform", pose((mix(from.x, place.x, k) + (1 - first) * (narrow ? 420 : -420)) * u, (mix(from.y, place.y, k) - Math.sin(clamp(k) * Math.PI) * (index ? 0 : 36) - out * (H / u) * 0.95) * u, mix(from.s, size, clamp(k)) * u, (1 - k) * (index ? 7 : 0) + (1 - first) * -9 - leaving * 4));
      write(agent, "visibility", (index ? k > 0 : first > 0) && leaving < 1 ? "visible" : "hidden");
      write(agent, "--slip", seg(t, 18.2 + index * 0.13, 18.65 + index * 0.13, settle).toFixed(3));
      write(agent, "--answer", seg(t, 18.75 + index * 0.13, 19.0 + index * 0.13).toFixed(3));
    });

    // Making one: say the job, hand over two files, and there it is.
    const makerIn = seg(t, 19.75, 20.3, arrive);
    const flip = seg(t, 21.7, 21.98, (k) => k * k);
    const flop = seg(t, 21.98, 22.3, arrive);
    write(maker, "visibility", makerIn > 0 && flip < 1 ? "visible" : "hidden");
    write(maker, "transform", pose(P.maker.x * u, (P.maker.y + (1 - makerIn) * 520) * u, P.maker.s * u, (1 - makerIn) * 3, 0, flip * 90));
    write(makerTold, "text", upTo(subject.agents.made.told, (t - 20.3) / 0.55));
    write(makerCaret[0]!, "opacity", t > 20.2 && t < 20.95 ? "1" : "0");
    write(makerGo, "scale", String(1 - 0.05 * bump(t, 21.58, 0.08)));
    files.forEach((file, index) => {
      const k = seg(t, 20.75 + index * 0.18, 21.2 + index * 0.18);
      const from = narrow ? { x: index ? 70 : -70, y: bottom + 50 } : { x: corner.x, y: corner.y - 70 };
      const to = onMaker(chipsAt[index] ?? continueAt);
      write(file, "transform", pose(mix(from.x, to.x, k) * u, (mix(from.y, to.y, k) - Math.sin(k * Math.PI) * 130) * u, mix(narrow ? 0.9 : 1.1, 0.72, k) * u, Math.sin(k * Math.PI) * 7));
      write(file, "opacity", (clamp(k * 12) * (1 - seg(k, 0.94, 1, linear))).toFixed(3));
      write(chips[index]!, "opacity", seg(k, 0.94, 1, linear).toFixed(3));
    });
    const madeOut = seg(t, 22.42, 22.85);
    write(made, "--slip", seg(t, 22.0, 22.3, settle).toFixed(3));
    write(made, "visibility", flop > 0 && madeOut < 1 ? "visible" : "hidden");
    write(made, "transform", pose(P.made.x * u, (P.made.y - madeOut * (H / u)) * u, P.made.s * u, -madeOut * 4, 0, -90 * (1 - flop)));

    // Hands.
    for (const [name, run] of Object.entries(handTracks)) {
      const hand = hands[name];
      if (!hand) continue;
      const at = run(t);
      write(hand, "transform", `translate3d(${(at.x * u).toFixed(1)}px, ${(at.y * u).toFixed(1)}px, 0) scale(${(mix(1, 0.86, at.p) * (narrow ? 1 : clamp(u, 0.9, 1.3))).toFixed(3)})`);
      write(hand, "opacity", at.o.toFixed(3));
    }

    // The task is set on ManageBac, and is in Spectra a moment later.
    const mbIn = seg(t, -2.6, -1.95, arrive);
    const mbOut = seg(t, -0.15, 0.45);
    const beside = seg(t, -1.6, -0.95);
    const mb = { x: mix(P.mb.x, P.mbAside.x, beside), y: mix(P.mb.y, P.mbAside.y, beside), s: mix(P.mb.s, P.mbAside.s, beside) };
    write(managebac, "visibility", t > -2.7 && mbOut < 1 ? "visible" : "hidden");
    write(managebac, "transform", pose((mb.x - mbOut * (narrow ? 0 : 640)) * u, (mb.y + (1 - mbIn) * (H / u) * 0.95 + (narrow ? mbOut * 300 : 0)) * u, mb.s * u, mix(-2, 0, mbIn) - mbOut * (narrow ? 0 : 4)));
    write(managebac, "opacity", (1 - seg(t, 0.1, 0.45)).toFixed(3));
    write(managebac, "--taken", seg(t, -1.6, -1.4).toFixed(3));
    const fly = seg(t, -1.6, -0.95);
    const unfold = seg(t, -1.05, -0.55, arrive);
    const lifted = Math.sin(fly * Math.PI);
    write(ticket, "transform", pose(mix(mb.x + rowAt.x * mb.s, P.task.x, fly) * u, (mix(mb.y + rowAt.y * mb.s, P.task.y - (narrow ? 130 : 190), fly) - lifted * 70) * u, u * mix(P.mb.s, cardWidth / rowAt.w, fly), lifted * 3));
    write(ticket, "opacity", (seg(t, -1.64, -1.58, linear) * (1 - seg(t, -0.98, -0.8))).toFixed(3));
    write(ticket, "--lift", lifted.toFixed(3));
    const toFan = seg(t, 0.02, 0.8);
    const fanned = free[0]!(clamp(t, 0, 2));
    write(task, "visibility", unfold > 0 && t < TURN[1] ? "visible" : "hidden");
    write(task, "transform", pose((toFan > 0 ? fanned.x : P.task.x) * u, (toFan > 0 ? fanned.y : P.task.y) * u, (toFan > 0 ? (fanned.s / cardScale) * P.task.s : P.task.s) * u, toFan > 0 ? fanned.r : 0, 0, 90 * seg(t, TURN[0], TURN[1], (k) => k * k)));
    write(taskCard, "--shown", unfold.toFixed(3));
    write(task, "opacity", seg(t, -1.02, -0.85).toFixed(3));

    write(lightOther, "opacity", (other(t) * (1 - swap)).toFixed(3));

    // The words of the page.
    lines.forEach((line, index) => {
      const caption = captions[index]!;
      const [from, to, end, gone] = line.at;
      const visible = t > from && t < gone;
      write(caption, "visibility", visible ? "visible" : "hidden");
      if (!visible) return;
      const k = clamp((t - from) / (to - from));
      const spans = captionWords[index]!;
      const count = spans.length;
      spans.forEach((span, place) => {
        const mine = clamp(k * (count + 4) - place, 0, 4) / 4;
        write(span, "--w", mine.toFixed(3));
      });
      write(caption, "opacity", ((1 - seg(t, end, gone, linear)) * (1 - seg(shift?.k ?? 0, 0, 0.3, linear))).toFixed(3));
    });
    // Taken from the end, the next one brings the top of the page with it.
    const heroGone = shift?.end ? 1 - seg(shift.k, 0.55, 1) : seg(t, OPENS + 0.12, OPENS + 0.6);
    write(hero, "opacity", (1 - heroGone).toFixed(3));
    write(hero, "transform", `translate3d(0, ${(-heroGone * 70 * u).toFixed(1)}px, 0)`);
    write(hero, "visibility", heroGone >= 1 ? "hidden" : "visible");
    write(heroFoot, "opacity", (1 - clamp(heroGone * 2)).toFixed(3));
    write(heroFoot, "visibility", heroGone >= 0.5 ? "hidden" : "visible");
  }

  function label(node: HTMLElement, text: string, k: number) {
    write(node, "opacity", clamp(k * 5 + 0.2 * Number(k > -0.2)) > 0 && k > -0.15 ? "1" : "0");
    write(node.firstElementChild as HTMLElement, "text", upTo(text, k));
    write(node, "data-writing", k > -0.15 && k < 1.2 ? "true" : "");
  }

  return {
    play,
    leave() {
      cancelAnimationFrame(bursting);
      canvas.style.visibility = "hidden";
      for (const id of lit.keys()) dim(id, 200);
    },
  };
}

/** Up and back down around a moment. */
function bump(t: number, at: number, half: number) {
  return glide(clamp(1 - Math.abs(t - at) / half));
}
/** A ring that goes out from a press. */
function bumpOut(t: number, from: number, to: number) {
  const k = clamp((t - from) / (to - from));
  return k <= 0 || k >= 1 ? 0 : k;
}
