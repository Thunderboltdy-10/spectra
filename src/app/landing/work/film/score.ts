import { shine, dim, HUE } from "../../spectra/light/light";
import { arrive, clamp, glide, leave, level, linear, mix, pose, seg, settle, track, writer, type Write } from "./engine";
import { CLASSMATES, clock, DAYS, linesFor, OPENS, WAITING } from "./script";
import type { Subject } from "./subjects";

/*
 * The choreography. One object, the assignment's sleeve, is on the stage from
 * the first beat to the last; its papers leave it, become the thing being
 * worked on, and go back. `compose` reads the stage once per size and returns
 * `play(p)`, which places everything for that point of the scroll. Times in
 * here are the story's own (script.ts, `clock`).
 */

type Pose = { x: number; y: number; s: number; r: number; rx: number; ry: number };
const REST: Pose = { x: 0, y: 0, s: 1, r: 0, rx: 0, ry: 0 };
type Point = { x: number; y: number };

/** The order the sheets fall in as the page opens: instructions, source, draft, board, notes. */
const DROP = [2, 1, 4, 3, 0];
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
  doc: { w: 1180, h: 980, page: 760, window: 860, chrome: 160, desk: 30 },
  board: { w: 1040, h: 890, top: 150 },
  slots: [
    { x: -178, y: -112, s: 0.28, r: -2.6 },
    { x: -92, y: -134, s: 0.28, r: -1.2 },
    { x: 2, y: -152, s: 0.29, r: 0.7 },
    { x: 100, y: -158, s: 0.2, r: -1 },
    { x: 180, y: -118, s: 0.28, r: 2.2 },
  ],
  hero: { x: 336, y: 86, s: 1.06, r: -3, rx: 5, ry: -11 },
  away: { x: 0, y: 610, s: 0.95 },
  near: { x: 300, y: 40, s: 1.08 },
  corner: { x: -551, y: 262, s: 0.34 },
  fan: { gap: 264, y: 40, s: 0.32, board: 0.24, label: 218 },
  window: { x: 184, y: 88, s: 0.8 },
  aside: -150,
  article: { x: 506, y: 66, s: 0.42, r: 2.5 },
  diagram: { x: 200, y: 30, s: 0.76 },
  sheet: { x: 96, y: 66, s: 0.72 },
  read: { x: 144, y: 66, s: 0.56 },
  mb: { x: -300, y: 62, s: 1 },
  task: { x: 406, y: 58, s: 1 },
  ticket: { x: -221, y: 7 },
  pop: { x: 330, y: 20, s: 1.12 },
  desk: { x: 183, y: 56, s: 1 },
  week: { x: 176, y: 54 },
  edge: -300,
  wall: { cols: 6, rows: 4, cx: 222, cy: 152, y: 100, ours: 8, s: 0.324 },
  shelf: { ours: { x: -434, y: 70, s: 0.68 }, first: -52, gap: 286 },
  notes: { x: 506, y: [-150, 60] as [number, number] },
};
type Plan = typeof WIDE;
const NARROW: Plan = {
  design: [390, 760] as unknown as Plan["design"],
  sleeve: { w: 330, h: 258, front: 66 },
  doc: { w: 366, h: 690, page: 366, window: 520, chrome: 92, desk: 0 },
  board: { w: 360, h: 416, top: 86 },
  slots: [
    { x: -92, y: -78, s: 0.3, r: -2.6 },
    { x: -47, y: -90, s: 0.3, r: -1.2 },
    { x: 1, y: -98, s: 0.31, r: 0.7 },
    { x: 53, y: -104, s: 0.3, r: -1 },
    { x: 93, y: -82, s: 0.3, r: 2.2 },
  ],
  hero: { x: 0, y: 208, s: 0.98, r: -2, rx: 4, ry: -7 },
  away: { x: 0, y: 560, s: 0.95 },
  near: { x: 0, y: 92, s: 1.04 },
  corner: { x: 0, y: 590, s: 0.8 },
  fan: { gap: 236, y: 50, s: 0.6, board: 0.6, label: 226 },
  window: { x: 0, y: 160, s: 0.98 },
  aside: 0,
  article: { x: 12, y: 300, s: 0.86, r: 1.6 },
  diagram: { x: 0, y: 84, s: 1 },
  sheet: { x: 0, y: 84, s: 0.76 },
  read: { x: 0, y: 112, s: 0.56 },
  mb: { x: 0, y: -70, s: 0.53 },
  task: { x: 0, y: 150, s: 0.8 },
  ticket: { x: -82, y: 3 },
  pop: { x: 0, y: 30, s: 1 },
  desk: { x: 0, y: 96, s: 1 },
  week: { x: 0, y: 66 },
  edge: 0,
  wall: { cols: 4, rows: 6, cx: 91, cy: 86, y: 40, ours: 9, s: 0.24 },
  shelf: { ours: { x: 0, y: -14, s: 0.86 }, first: 246, gap: 290 },
  notes: { x: 30, y: [140, 250] },
};

/** A phone's plan for its own height: the words are at the top, so the scenes hang from there. */
function fitted(tall: number): Plan {
  const up = -tall / 2;
  const foot = tall / 2;
  const sleeve = clamp((tall - 380) / 410, 0.74, 0.98);
  return {
    ...NARROW,
    hero: { ...NARROW.hero, s: sleeve, y: Math.min(208, foot - 58 - 129 * sleeve) },
    fan: { ...NARROW.fan, y: Math.min(up + 472, foot - 262) },
    sheet: { ...NARROW.sheet, y: up + 458 },
    mb: { ...NARROW.mb, y: up + 352 },
    task: { ...NARROW.task, y: Math.min(up + 572, foot - 176) },
    week: { ...NARROW.week, y: Math.min(up + 488, foot - 240) },
    wall: { ...NARROW.wall, y: up + 220 + Math.min(86, (tall - 236) / 6) * 2.85, cy: Math.min(86, (tall - 236) / 6) },
  };
}

export type Stage = {
  root: HTMLElement;
  world: HTMLElement;
  subject: Subject;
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

export function compose({ root, world, subject }: Stage) {
  const W = root.clientWidth;
  const H = root.clientHeight;
  const narrow = W < 900 && W / H < 1.05;
  const u = narrow ? Math.min(W / 390, H / 700, 1.5) : clamp(Math.min(W / WIDE.design[0], H / WIDE.design[1]), 0.5, 1.5);
  const P: Plan = narrow ? fitted(H / u) : WIDE;
  root.dataset.narrow = narrow ? "true" : "false";
  root.style.setProperty("--u", String(u));
  const page = root.closest<HTMLElement>(".wk-root");
  page?.style.setProperty("--u", String(u));
  page?.style.setProperty("--edge", `${Math.max(narrow ? 20 : 28, W / 2 - 656 * u)}px`);

  const write: Write = writer();
  const one = <T extends HTMLElement>(selector: string, from: ParentNode = root) => from.querySelector<T>(selector);
  const all = <T extends HTMLElement>(selector: string, from: ParentNode = root) => [...from.querySelectorAll<T>(selector)];
  const mark = (name: string, from: ParentNode = root) => all(`[data-k="${name}"]`, from);

  const sleeve = { back: one("[data-body=back]")!, front: one("[data-body=front]")!, flap: one("[data-body=flap]")! };
  const sheets = [0, 1, 2, 3, 4].map((index) => one(`[data-sheet="${index}"]`)!);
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
  const carets = { a: mark("caret-a", doc), b: mark("caret-b", doc) };
  const figures = mark("figure", doc);
  const says = all("[data-says]", sleeve.front);
  const ours = one("[data-k=ours]", sleeve.front)!;
  const words = all(".wk-sleeve-words, .wk-sleeve-says, .wk-sleeve-foot", sleeve.front);
  const due = mark("due", sleeve.front)[0]!;
  const press = { go: mark("press-continue")[0]!, hand: mark("press-hand")[0]!, from: mark("from")[0]! };
  const lines = linesFor(subject);
  const captions = lines.map((line) => one(`[data-line="${line.id}"]`)!);
  const captionWords = captions.map((caption) => all("span[data-word]", caption));
  const hero = one("[data-k=hero]")!;
  const heroFoot = one("[data-k=hero-foot]")!;
  const planes = Object.fromEntries([...(page?.querySelectorAll<HTMLElement>("[data-plane]") ?? [])].map((node) => [node.dataset.plane!, node]));
  const managebac = one("[data-k=mb]")!;
  const task = one("[data-k=task]")!;
  const ticket = one("[data-k=ticket]")!;
  const pop = one("[data-k=pop]")!;
  const popSwitch = one("[data-k=switch]", pop)!;
  const popYes = one("[data-k=pop-yes]", pop)!;
  const desk = one("[data-k=desk]")!;
  const marking = { score: one("[data-k=score]", desk)!, words: one("[data-k=feedback]", desk)!, back: one("[data-k=return]", desk)!, said: one("[data-k=return-words]", desk)!, ai: one("[data-k=ai]", desk)!, line: one("[data-k=ai-line]", desk)!, ours: one("[data-k=our-state]", desk)! };
  const boardTop = one(".wk-board-top")!;
  const feet = all(".wk-foot-wrap", doc);
  const night = document.querySelector<HTMLElement>("[data-k=night]");
  const header = page?.querySelector<HTMLElement>(".wk-header");
  const week = one("[data-k=week]")!;
  const weekDays = all("[data-week-row]", week);
  const weekWork = all("[data-week-work]", week);
  const weekBusy = all("[data-week-busy]", week);
  const wall = one("[data-k=wall]")!;
  const cells = all("[data-class]", wall);
  const shelf = all("[data-k=kept]");
  const island = one("[data-k=island]")!;
  const islandText = one("[data-k=island-text]")!;
  const quote = one("[data-k=quote]")!;
  const key = mark("key")[0]!;
  const hands = Object.fromEntries(all("[data-hand]").map((node) => [node.dataset.hand!, node]));
  const reviews = all("[data-k=review]");
  const drawn = (name: string) => mark(`fill-${name}`)[0]!;
  const figureParts = {
    names: drawn("names"), dotA: drawn("dot-a"), arrives: drawn("arrives"), arrived: drawn("arrived"),
    dotB: drawn("dot-b"), guides: drawn("guides"), first: drawn("first"), second: drawn("second"),
  };
  const arrivesBy = drawn("arrives").dataset.how;
  const notes = { you: one("[data-k=label-you]")!, leo: one("[data-k=label-leo]")! };

  // Everything below is in stage units; `u` turns them into pixels as they are written.
  const top = -H / 2 / u;
  const bottom = H / 2 / u;
  const corner = narrow ? { ...P.corner, y: bottom + 190 } : { ...P.corner, y: Math.min(P.corner.y, bottom - 150) };
  const away = { ...P.away, y: bottom + (narrow ? 130 : 178) };
  const windowTop = narrow ? top + 228 : 0;
  const win = narrow ? { ...P.window, y: windowTop + (P.doc.h / 2) * P.window.s } : P.window;
  const D = P.doc;
  const halfPage = (D.w - D.page) / 2;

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
    [15.36, corner],
    [15.96, { ...P.near }],
    [16.45, { ...P.near }, linear],
    [17.15, { ...P.near, y: P.near.y - 8 }],
    // Out to the class: its place in the wall.
    [18.0, wallSpot()],
    [18.95, wallSpot()],
    [19.6, corner],
    [22.35, corner],
    [23.05, { ...P.near }],
    [23.8, { ...P.near }],
    [24.5, P.shelf.ours],
  ]);

  function wallSpot() {
    const { cols, cx, cy, y, ours: cell, s, rows } = P.wall;
    return { x: ((cell % cols) - (cols - 1) / 2) * cx, y: (Math.floor(cell / cols) - (rows - 1) / 2) * cy + y, s };
  }

  const flap = level([[16.35, 0], [16.98, 1, glide], [19.05, 1], [19.5, 0, glide]]);
  const halo = level([[-3, 0.24], [-2.7, 0.24], [-2.2, 0], [16.4, 0], [16.95, 0.42, arrive], [17.7, 0.3], [18.6, 0], [22.6, 0], [23.1, 0.36], [23.8, 0.3], [24.5, 0.2]]);
  const heldUp = level([[-3, 1], [-2.5, 0], [2.6, 0], [3.0, 1], [3.7, 1], [4.0, 0], [15.4, 0], [15.8, 1], [17.0, 1], [17.4, 0], [22.7, 0], [23.1, 1], [23.8, 1], [24.2, 0.4]]);
  const nightAt = level([[11.45, 0], [12.15, 1], [14.35, 1], [15.0, 0]]);
  const open = level([[3.98, 0], [4.55, 1], [7.0, 1], [7.38, 0], [9.28, 0], [9.8, 1], [11.38, 1], [11.7, 0]]);
  const wipe = level([[9.95, 0], [10.4, 1, glide], [10.98, 1], [11.34, 0, glide]]);
  const aside = level([[5.35, 0], [5.85, 1], [6.85, 1], [7.2, 0]]);

  // When each sheet is out of the sleeve, and where it is while it is.
  const outs = [
    // It comes in as the task from ManageBac, not out of the sleeve.
    level([[-0.02, 0], [-0.01, 1], [2.24, 1], [2.86, 0]]),
    // On a narrow stage it covers the page, so it leaves as soon as the answer is found.
    level([[0.27, 0], [0.97, 1], [2.28, 1], [2.9, 0], [5.45, 0], [6.0, 1], ...(narrow ? [[6.28, 1], [6.62, 0]] : [[6.8, 1], [7.25, 0]]) as [number, number][]]),
    level([[0.32, 0], [1.02, 1], [2.32, 1], [2.94, 0], [3.7, 0], [4.4, 1], [7.05, 1], [7.65, 0], [9.0, 0], [9.6, 1], [11.4, 1], [11.95, 0], [14.3, 0], [14.9, 1], [15.35, 1], [15.95, 0], [19.3, 0], [19.95, 1], [22.4, 1], [22.95, 0]]),
    level([[0.37, 0], [1.07, 1], [2.36, 1], [2.98, 0], [11.55, 0], [12.2, 1]]),
    level([[0.42, 0], [1.12, 1], [2.4, 1], [3.02, 0]]),
  ];
  // The sheet is as wide as the card it takes over from.
  const cardScale = ((task.offsetWidth || 400) * P.task.s) / (sheets[0]!.offsetWidth || 760);
  const free: Array<(t: number) => Pose> = [0, 1, 2, 3, 4].map((index) => {
    const fanned = (t: number): Pose => {
      const pan = narrow ? mix(0, 4, seg(t, 1.12, 2.2, (k) => k)) : 2;
      const focus = Math.max(0, 1 - Math.abs(mix(-0.4, 4.4, clamp((t - 1.1) / 1.1)) - index) / 0.9);
      const lift = narrow ? 0 : glide(clamp(focus)) * 16;
      const spot = { ...REST, x: (index - pan) * P.fan.gap, y: P.fan.y - lift, s: (index === BOARD ? P.fan.board : P.fan.s) * (1 + (narrow ? 0 : 0.05 * glide(clamp(focus)))), r: (index - 2) * 0.7 };
      if (index) return spot;
      const k = seg(t, 0.02, 0.8);
      return { ...spot, x: mix(P.task.x, spot.x, k), y: mix(P.task.y, spot.y, k) - Math.sin(k * Math.PI) * 26, s: mix(cardScale, spot.s, k), r: spot.r * k };
    };
    const later = track<Pose>(REST, index === DOC
      ? [[3, { ...win }], [12, { ...win }], [12.01, { ...P.sheet }], [17, { ...P.sheet }], [17.01, readAt()]]
      : index === ARTICLE
        ? [[3, narrow ? { ...P.article, y: bottom - 118 } : { ...P.article }]]
        : [[3, { ...P.diagram }]]);
    return (t) => (t < 3 ? fanned(t) : later(t));
  });
  function readAt() {
    if (!narrow) return P.read;
    // On a phone it lies between the class at the top and the marking at the foot.
    const room = desk.offsetHeight - 62 - 196;
    return { x: 0, y: top + 200 + 62 + room / 2, s: (room - 18) / D.h };
  }
  const landing = level([[14.62, 0], [15.12, 1]]);

  const figure = middle(figures[0] ?? null, doc);
  const answer = middle(found[0] ?? null, doc);
  const keyAt = middle(key, sheets[ARTICLE]!);
  const goAt = middle(press.go, sleeve.front);
  const handAt = middle(press.hand, sleeve.front);
  const boardLabel = { you: middle(notes.you, sheets[BOARD]!), leo: middle(notes.leo, sheets[BOARD]!) };
  const popAt = { throw: middle(popSwitch, pop), yes: middle(popYes, pop) };
  const markAt = { back: middle(marking.back, desk), score: middle(marking.score, desk) };
  const workSpots = weekWork.map((block) => middle(block, week));
  const frontDrop = P.sleeve.front / 2;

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
  const give = onNear(handAt);
  const buyers = diagramAt(boardLabel.you);
  const sellers = diagramAt(boardLabel.leo);
  // Each writes from the side of the board that is nearer.
  const leoSide = sellers.x > P.diagram.x ? -1 : 1;
  const aside2 = narrow ? 62 : 104;
  const backBy = narrow ? -34 : 16;
  const popSpot = { x: P.pop.x, y: P.pop.y };
  const onPop = (local: Point) => ({ x: popSpot.x + local.x * P.pop.s, y: popSpot.y + local.y * P.pop.s });
  const thrown = onPop(popAt.throw);
  const agreed = onPop(popAt.yes);
  const deskY = narrow ? top + 200 + (desk.offsetHeight / 2) * P.desk.s : P.desk.y;
  const giveBack = { x: P.desk.x + markAt.back.x * P.desk.s, y: deskY + markAt.back.y * P.desk.s };
  const givenMark = { x: P.desk.x + markAt.score.x * P.desk.s, y: deskY + markAt.score.y * P.desk.s };
  const foundAt = on({ ...REST, ...win }, { x: (narrow ? -40 : answer.x - 40) + P.aside, y: answer.y + D.chrome + D.desk });
  const keyOut = on(free[ARTICLE]!(6), keyAt);
  const handTracks: Record<string, (t: number) => Hand> = {
    you: track<Hand>(still, [
      [3.12, { x: go.x + 220, y: go.y + 190, o: 0 }], [3.2, { o: 1 }], [3.52, { x: go.x + 34, y: go.y + 8 }], [3.6, { p: 1 }, linear], [3.68, { p: 0 }, linear], [3.8, { o: 1 }], [3.95, { o: 0 }],
      [13.3, { x: buyers.x + 260, y: buyers.y - 210, o: 0 }], [13.42, { o: 1 }], [13.75, { x: buyers.x + aside2, y: buyers.y + 12 }], [14.25, { x: buyers.x + aside2 + 40, y: buyers.y - 6 }], [14.4, { o: 0 }],
      [15.85, { x: give.x + 210, y: give.y + 190, o: 0 }], [15.92, { o: 1 }], [16.2, { x: give.x + 34, y: give.y + 8 }], [16.27, { p: 1 }, linear], [16.34, { p: 0 }, linear], [16.45, { o: 1 }], [16.6, { o: 0 }],
    ]),
    leo: track<Hand>(still, [
      [12.5, { x: sellers.x + leoSide * (narrow ? 90 : 380), y: sellers.y + 240, o: 0 }], [12.62, { o: 1 }], [13.2, { x: sellers.x + leoSide * (narrow ? 60 : 290), y: sellers.y + 120 }], [13.92, { x: sellers.x + leoSide * aside2, y: sellers.y + 16 }], [14.25, { x: sellers.x + leoSide * (aside2 + 60), y: sellers.y + 46 }], [14.4, { o: 0 }],
    ]),
    spectra: track<Hand>(still, [
      [5.9, { x: keyOut.x + 120, y: keyOut.y + 150, o: 0 }], [6.0, { o: 1 }], [6.2, { x: keyOut.x + 30, y: keyOut.y + 14 }], [6.55, { x: foundAt.x + (narrow ? 0 : 60), y: foundAt.y + 22 }], [6.85, { x: foundAt.x + (narrow ? 40 : 150), y: foundAt.y + 40 }], [7.0, { o: 0 }],
    ]),
    teacher: track<Hand>(still, [
      [21.0, { x: givenMark.x + (narrow ? 100 : 160), y: givenMark.y + 210, o: 0 }], [21.1, { o: 1 }], [21.3, { x: givenMark.x + 26, y: givenMark.y + 16 }], [21.75, { x: givenMark.x + 40, y: givenMark.y + 40 }],
      [21.95, { x: giveBack.x + backBy, y: giveBack.y + 8 }], [22.0, { p: 1 }, linear], [22.06, { p: 0 }, linear], [22.3, { x: giveBack.x + backBy + 24, y: giveBack.y + 40 }], [22.42, { o: 0 }],
    ]),
  };
  /** The student's hand while the hand-in question is open. */
  const answering = track<Hand>({ ...still, o: 1 }, [
    [0, { x: give.x + 34, y: give.y + 8, o: 1 }], [0.3, { x: give.x + 34, y: give.y + 8 }], [0.68, { x: thrown.x + 8, y: thrown.y + 6 }], [0.74, { p: 1 }, linear], [0.8, { p: 0 }, linear],
    [1.0, { x: thrown.x + 8, y: thrown.y + 6 }], [1.26, { x: agreed.x + 10, y: agreed.y + 6 }], [1.32, { p: 1 }, linear], [1.38, { p: 0 }, linear], [1.5, { o: 0 }],
  ]);

  // The sheets of card everything stands on: how far each is above the foot of the window.
  const wide = Math.max(1700, W / u + 240);
  for (const plane of Object.values(planes)) if (plane.classList.contains("wk-plane-wide")) plane.style.setProperty("--wide", `${wide}`);
  const edge = narrow ? top + 98 : P.edge;
  const down = bottom + 70;
  const cardUnder = track<Pose>(REST, [
    [-3, narrow ? { x: 70, y: 560, r: -7 } : { x: 758, y: 128, r: -11 }], [-2.9, {}],
    [-2.1, narrow ? { x: 0, y: 1000, r: 0 } : { x: 900, y: 1160, r: 4 }],
  ]);
  const cardOver = track<Pose>(REST, [
    [-3, narrow ? { x: 30, y: 720, r: 5 } : { x: 640, y: 700, r: 5 }], [-2.9, {}],
    [-2.0, narrow ? { x: 569, y: P.mb.y + 714, r: 0 } : { x: 906, y: 270, r: 0 }], [-0.2, {}],
    [0.7, narrow ? { x: 0, y: 610, r: 0 } : { x: 0, y: 620, r: 0 }], [2.35, {}],
    [3.0, { y: down + 600 }],
  ]);
  const rises: Record<string, (t: number) => number> = Object.fromEntries(
    DAYS.map((day) => [day.short, level([[day.from, down], [day.from + 0.62, edge], [16.95, edge], [17.55, down]])]),
  );
  const wallEdge = narrow ? top + 98 : -212;
  rises.desk = level([[17.35, down], [18.05, wallEdge], [18.95, wallEdge], [19.6, edge], [22.35, edge], [22.95, down]]);
  rises.shelf = level([[22.75, down], [23.35, narrow ? 330 : 236], [23.85, narrow ? 330 : 236], [24.6, narrow ? -40 : 96]]);

  const cellAt = (cell: number) => ({ x: ((cell % P.wall.cols) - (P.wall.cols - 1) / 2) * P.wall.cx, y: (Math.floor(cell / P.wall.cols) - (P.wall.rows - 1) / 2) * P.wall.cy });
  const ourCell = cellAt(P.wall.ours);
  const cellOf = (index: number) => (index < P.wall.ours ? index : index + 1);
  cells.forEach((cell, index) => {
    const spot = cellAt(cellOf(index));
    cell.style.translate = `${spot.x * u}px ${spot.y * u}px`;
  });
  const reach = CLASSMATES.map((_, index) => {
    const spot = cellAt(cellOf(index));
    return Math.hypot(spot.x - ourCell.x, spot.y - ourCell.y) / P.wall.cx;
  });

  const lit = new Map<string, number>();
  const light = (id: string, strength: number, source: Parameters<typeof shine>[1]) => {
    const was = lit.get(id) ?? 0;
    const next = Math.round(strength * 25) / 25;
    if (was === next) return;
    lit.set(id, next);
    if (next <= 0) dim(id, 260);
    else shine(id, { ...source, strength: next, ease: 160 });
  };

  /** A stretch of text, as far as it has been written. */
  const upTo = (text: string, k: number) => text.slice(0, Math.round(text.length * clamp(k)));

  function play(p: number, intro = 1, lean: Point = { x: 0, y: 0 }) {
    const { t, coach, hand: agreeing } = clock(p);
    const s = { ...S(t) };
    // It arrives once, as the page opens; and while it is held up it turns a little toward the pointer.
    const come = seg(intro, 0, 0.5, arrive);
    s.y += (1 - come) * 260;
    s.rx += (1 - come) * 18;
    const held = heldUp(t);
    s.ry += lean.x * 7 * held;
    s.rx -= lean.y * 5 * held;
    write(world, "opacity", seg(intro, 0, 0.18, linear).toFixed(3));

    // The sleeve: its back, its front, the flap that closes it.
    write(sleeve.back, "transform", pose(s.x * u, s.y * u, s.s * u, s.r, s.rx, s.ry));
    write(sleeve.front, "transform", pose(s.x * u, s.y * u, s.s * u, s.r, s.rx, s.ry));
    const f = flap(t);
    write(sleeve.flap, "transform", `${pose(s.x * u, s.y * u, s.s * u, s.r, s.rx, s.ry)}`);
    write(sleeve.flap, "--fold", `${(-360 * (1 - f)).toFixed(2)}deg`);
    write(sleeve.flap, "opacity", f > 0.02 ? "1" : "0");
    // Behind the papers until it comes over the top.
    write(sleeve.flap, "z-index", f > 0.72 ? "24" : "8");
    write(sleeve.flap, "--seal", seg(t, 16.9, 17.12, settle).toFixed(3));
    write(sleeve.flap, "--seal-out", (1 - seg(t, 19.0, 19.2)).toFixed(3));
    light("wk-sleeve", halo(t) * seg(intro, 0.35, 0.9, linear), { el: sleeve.front, hues: SLEEVE_HUES[subject.id], flow: 0.5, rx: (narrow ? 60 : 130) * u, ry: (narrow ? 60 : 120) * u, halo: { radius: 22 } });

    // Its words.
    const speaking = t < 2.7 ? "start" : t < 15.45 ? "next" : t < 16.7 ? "handed" : t < 22.35 ? "sent" : "returned";
    for (const line of says) write(line, "opacity", line.dataset.says === speaking ? "1" : "0");
    write(press.go, "opacity", t < 15.45 ? "1" : "0");
    write(press.hand, "opacity", t >= 15.45 && t < 17 ? "1" : "0");
    write(press.from, "opacity", t >= 22.3 ? "1" : "0");
    write(press.go, "scale", String(1 - 0.05 * bump(t, 3.62, 0.08)));
    write(press.hand, "scale", String(1 - 0.05 * bump(t, 16.29, 0.08)));
    write(press.go, "--ring", bumpOut(t, 3.6, 4.0).toFixed(3));
    write(press.hand, "--ring", bumpOut(t, 16.302, 16.7).toFixed(3));
    write(due, "opacity", t < 16.7 ? "1" : "0");
    const inWall = seg(t, 17.42, 17.66) * (1 - seg(t, 19.0, 19.14));
    const wordsOut = 1 - seg(t, 17.12, 17.4) * (1 - seg(t, 19.14, 19.3));
    // As the flap comes down the name makes room for it.
    const room = seg(t, 16.56, 16.94) * (1 - seg(t, 19.1, 19.45));
    words.forEach((part) => {
      const foot = part.classList.contains("wk-sleeve-foot");
      write(part, "opacity", (wordsOut * (foot ? 1 - room : 1)).toFixed(3));
      if (!foot) write(part, "translate", `0 ${(room * P.sleeve.h * 0.3).toFixed(1)}px`);
    });
    write(ours, "opacity", inWall.toFixed(3));

    // Its papers.
    const night01 = nightAt(t);
    for (let index = 0; index < 5; index += 1) {
      const sheet = sheets[index]!;
      const slot = P.slots[index]!;
      // As the pointer comes near, they stand a little further out.
      const reachOut = (index === BOARD ? 10 : 16) * held * clamp(lean.x * 1.4) * (1 - f);
      const down = f * P.sleeve.h * 0.34;
      const drop = seg(intro, 0.3 + DROP[index]! * 0.09, 0.62 + DROP[index]! * 0.09, settle);
      // The papers stand behind the front, so they shift against it as it turns.
      const depth = (index === DOC ? 7 : 13) * held;
      const spot = on(s, { x: slot.x - lean.x * depth, y: slot.y + down - reachOut - lean.y * depth * 0.5 - (1 - drop) * P.sleeve.h * 1.7 });
      const inside: Pose = { ...REST, x: spot.x, y: spot.y, s: slot.s * s.s, r: slot.r + s.r, rx: s.rx, ry: s.ry };
      const o = outs[index]!(t);
      let at = inside;
      if (o > 0) {
        const goal = free[index]!(t);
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
      if (index === BOARD) {
        const l = landing(t);
        if (l > 0) {
          // The finished diagram goes into the essay, at the place left for it.
          const small = (free[DOC]!(15).s * figure.w) / P.board.w;
          const home = on(free[DOC]!(15), { x: figure.x, y: figure.y - (P.board.top / 2) * (figure.w / P.board.w) });
          at = { ...REST, x: mix(at.x, home.x, l), y: mix(at.y, home.y, l) - Math.sin(l * Math.PI) * 30, s: mix(at.s, small, l), r: Math.sin(l * Math.PI) * -2 };
        }
        write(sheet, "opacity", t < 15.12 ? "1" : "0");
        write(sheet, "--sheet-edge", (1 - seg(t, 14.72, 15.02)).toFixed(3));
        write(boardTop, "opacity", (1 - seg(t, 14.6, 14.85)).toFixed(3));
      }
      // The task card turns over, and its other side is the instructions.
      if (index === 0) {
        write(sheet, "opacity", t < -1.5 || t >= TURN[1] ? "1" : "0");
        if (t > 0 && t < TURN[2]) at.ry = -90 * (1 - seg(t, TURN[1], TURN[2]));
      }
      write(sheet, "transform", pose(at.x * u, at.y * u, at.s * u, at.r, at.rx, at.ry));
      write(sheet, "z-index", String(o > 0.3 ? (index === ARTICLE && t > 5 ? 36 : index === BOARD && t > 14 ? 34 : 30 + (2 - Math.abs(index - 2))) : 12 + (2 - Math.abs(index - 2))));
      write(sheet, "--lift", o.toFixed(3));
      const label = labels[index];
      if (label) {
        const shown = seg(t, 0.95 + index * 0.13, 1.15 + index * 0.13) * (1 - seg(t, 2.18, 2.36));
        const goal = free[index]!(Math.min(t, 2.6));
        write(label, "transform", pose(goal.x * u, (P.fan.y + P.fan.label) * u, u));
        write(label, "opacity", shown.toFixed(3));
      }
    }
    // The diagram, while it is the only light in the room.
    light("wk-board", night01 > 0.75 ? (night01 - 0.75) * 1.7 : 0, { el: sheets[BOARD], hues: SLEEVE_HUES[subject.id], flow: 0.5, rx: (narrow ? 60 : 150) * u, ry: (narrow ? 60 : 130) * u, halo: { radius: 16 } });

    // The page opens into an editor: the sheet stays, the window appears around it.
    const w = open(t);
    const across = halfPage * (1 - w);
    const under = (D.h - D.window) * w;
    const round = mix(6, 16, w);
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
    for (const chrome of chromes) write(chrome, "transform", `translateY(${(-(1 - w) * 105).toFixed(2)}%)`);
    for (const foot of feet) write(foot, "transform", `translateY(${((1 - w) * 150).toFixed(2)}%)`);
    for (const foot of feet) write(foot, "opacity", w > 0.2 ? "1" : "0");
    const slide = narrow ? seg(t, 5.3, 5.8) * (1 - seg(t, 6.85, 7.05)) * -92 : 0;
    const lower = narrow ? seg(t, 9.6, 10) * (1 - seg(t, 11.4, 11.7)) * -44 : 0;
    for (const sheet of pages) write(sheet, "transform", `translate3d(${(aside(t) * P.aside).toFixed(2)}px, ${((D.chrome + D.desk) * w + slide + lower).toFixed(2)}px, 0)`);

    // What is written in it.
    const firstTyped = upTo(subject.draft.typed, (t - 4.5) / 0.42);
    const foundText = upTo(subject.draft.found, (t - 6.5) / 0.34);
    const wordTyped = upTo(subject.draft.word, (t - 10.4) / 0.5);
    for (const node of typed) write(node, "text", firstTyped);
    for (const node of found) write(node, "text", foundText);
    for (const node of wordText) write(node, "text", wordTyped);
    const writingA = t > 4.42 && t < 6.45;
    const writingB = t > 10.34 && t < 11;
    for (const node of carets.a) write(node, "opacity", writingA ? "1" : "0");
    for (const node of carets.b) write(node, "opacity", writingB ? "1" : "0");
    for (const node of figures) write(node, "opacity", t >= 15.1 ? "1" : "0");
    const fresh = 1 - seg(t, 7.0, 7.4);
    for (const node of found) write(node, "--fresh", clamp(fresh).toFixed(3));

    // The question, and the answer coming from the article.
    const asked = seg(t, 4.92, 5.14, settle) * (1 - seg(t, 6.86, 7.02, leave));
    write(island, "transform", `translate3d(calc(-50% + ${(aside(t) * P.aside).toFixed(1)}px), ${((1 - asked) * 220).toFixed(2)}px, 0) scale(${mix(0.9, 1, clamp(asked)).toFixed(4)})`);
    write(island, "opacity", clamp(asked * 1.6).toFixed(3));
    write(islandText, "text", t < 5.56 ? upTo(subject.question, (t - 5.12) / 0.34) : t < 6.2 ? "Looking in your files…" : subject.answer);
    write(island, "data-busy", t > 5.56 && t < 6.2 ? "true" : "");
    write(key, "--on", seg(t, 6.0, 6.22).toFixed(3));
    const carry = seg(t, 6.24, 6.55);
    const carried = Math.min(seg(t, 6.2, 6.26), 1 - seg(t, 6.5, 6.6));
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
    const shift = seg(t, 13.02, 13.42);
    if (arrivesBy === "draw") write(figureParts.arrives, "--left", (1 - shift).toFixed(3));
    else write(figureParts.arrives, "transform", `translateY(${(180 * (1 - shift)).toFixed(1)}px)`);
    write(figureParts.arrives, "opacity", clamp(shift * 5).toFixed(3));
    write(figureParts.arrived, "opacity", seg(t, 13.34, 13.5).toFixed(3));
    write(figureParts.dotB, "scale", seg(t, 13.36, 13.5, settle).toFixed(3));
    write(figureParts.guides, "opacity", seg(t, 13.4, 13.56).toFixed(3));
    write(figureParts.first, "scale", `1 ${seg(t, 13.46, 13.72).toFixed(3)}`);
    write(figureParts.second, "scale", `1 ${seg(t, 13.6, 13.84).toFixed(3)}`);
    label(notes.you, subject.board.you.text, (t - 13.76) / 0.18);
    label(notes.leo, subject.board.leo.text, (t - 13.93) / 0.18);

    // The class.
    const out = seg(t, 17.15, 18.0);
    const past = seg(t, 18.95, 19.45);
    const inside = out > 0 && past < 1;
    write(wall, "visibility", inside ? "visible" : "hidden");
    if (inside) {
      const k = s.s / P.wall.s;
      const grown = past > 0 ? 1 + past * 0.12 : k;
      const centre = past > 0 ? wallSpot() : s;
      write(wall, "transform", `translate3d(${((centre.x - ourCell.x * grown) * u).toFixed(2)}px, ${((centre.y - ourCell.y * grown) * u).toFixed(2)}px, 0) scale(${grown.toFixed(4)})`);
      write(wall, "opacity", (clamp(out * 4) * (1 - past)).toFixed(3));
      cells.forEach((cell, index) => {
        if (WAITING.includes(index)) return;
        const at = 17.72 + reach[index]! * 0.12;
        write(cell, "--shut", seg(t, at, at + 0.22).toFixed(3));
        write(cell, "--glow", bump(t, at + 0.2, 0.2).toFixed(3));
      });
    }

    // The teacher's agent reads the draft with them before it is handed in.
    reviews.forEach((review, index) => {
      const k = seg(coach, 0.45 + index * 0.55, 0.95 + index * 0.55) * (1 - seg(t, 15.36, 15.55));
      write(review, "transform", pose((P.notes.x + (1 - k) * 50) * u, (narrow ? bottom - (index ? 126 : 256) : P.notes.y[index]!) * u, u, (1 - k) * 3));
      write(review, "opacity", k.toFixed(3));
    });

    // Are you sure? The question before a hand-in.
    const openPop = seg(agreeing, 0.02, 0.26, settle) * (1 - seg(agreeing, 1.36, 1.48));
    write(pop, "transform", pose(popSpot.x * u, (popSpot.y + (1 - openPop) * 26) * u, P.pop.s * u * mix(0.94, 1, openPop)));
    write(pop, "opacity", clamp(openPop * 1.4).toFixed(3));
    write(pop, "visibility", openPop > 0.001 ? "visible" : "hidden");
    write(popSwitch, "--on", seg(agreeing, 0.72, 0.86).toFixed(3));
    write(popYes, "scale", String(1 - 0.05 * bump(agreeing, 1.32, 0.06)));

    // The teacher's side: the list, the draft, a mark and a few words.
    const desked = seg(t, 19.05, 19.7) * (1 - seg(t, 22.3, 22.75));
    write(desk, "visibility", desked > 0.001 ? "visible" : "hidden");
    if (desked > 0.001) {
      const leaving = seg(t, 22.3, 22.75);
      write(desk, "transform", pose(P.desk.x * u, (deskY + (1 - seg(t, 19.05, 19.7)) * 560 + leaving * 60) * u, P.desk.s * u));
      write(desk, "opacity", (1 - leaving).toFixed(3));
      write(marking.ai, "--open", seg(t, 20.15, 20.45).toFixed(3));
      write(marking.line, "opacity", seg(t, 20.3, 20.5).toFixed(3));
      write(marking.score, "text", upTo(String(subject.mark.score), (t - 21.3) / 0.1));
      write(marking.words, "text", upTo(subject.feedback, (t - 21.44) / 0.42));
      write(marking.back, "scale", String(1 - 0.05 * bump(t, 22.02, 0.06)));
      write(marking.said, "text", t < 22.04 ? "Return" : "Returned");
      write(marking.ours, "text", t < 22.04 ? "Handed in" : `${subject.mark.score} / ${subject.mark.of}`);
      write(marking.ours, "data-state", t < 22.04 ? "handed_in" : "returned");
    }

    // Every piece of work has a sleeve of its own.
    shelf.forEach((card, index) => {
      const k = seg(t, 23.95 + index * 0.12, 24.5 + index * 0.12);
      const x = narrow ? 0 : P.shelf.first + index * P.shelf.gap;
      const y = narrow ? P.shelf.first + index * P.shelf.gap : P.shelf.ours.y - 2;
      write(card, "transform", pose((x + (narrow ? 0 : (1 - k) * 420)) * u, (y + (narrow ? (1 - k) * 300 : 0)) * u, u, (1 - k) * 5));
      write(card, "opacity", clamp(k * 3).toFixed(3));
      write(card, "visibility", k > 0.001 ? "visible" : "hidden");
    });

    // Hands.
    for (const [name, run] of Object.entries(handTracks)) {
      const hand = hands[name];
      if (!hand) continue;
      const at = name === "you" && agreeing > 0 && t <= 16.3 ? answering(agreeing) : run(t);
      write(hand, "transform", `translate3d(${(at.x * u).toFixed(1)}px, ${(at.y * u).toFixed(1)}px, 0) scale(${(mix(1, 0.86, at.p) * (narrow ? 1 : clamp(u, 0.9, 1.3))).toFixed(3)})`);
      write(hand, "opacity", at.o.toFixed(3));
    }

    // The task is set on ManageBac, and is in Spectra a moment later.
    const mbIn = seg(t, -2.5, -1.85, arrive);
    const mbOut = seg(t, -0.15, 0.45);
    write(managebac, "visibility", t > -2.6 && mbOut < 1 ? "visible" : "hidden");
    write(managebac, "transform", pose((P.mb.x - mbOut * 520) * u, (P.mb.y + (1 - mbIn) * (H / u) * 0.9) * u, P.mb.s * u, mix(-3, 0, mbIn) - mbOut * 4));
    write(managebac, "opacity", (1 - seg(t, 0.1, 0.45)).toFixed(3));
    write(managebac, "--taken", seg(t, -1.55, -1.35).toFixed(3));
    const fly = seg(t, -1.55, -0.95);
    const unfold = seg(t, -1.05, -0.55, arrive);
    const lifted = Math.sin(fly * Math.PI);
    write(ticket, "transform", pose(mix(P.mb.x + P.ticket.x + 296 * P.mb.s, P.task.x, fly) * u, (mix(P.mb.y + P.ticket.y, P.task.y - (narrow ? 130 : 196), fly) - lifted * 60) * u, u * P.mb.s * mix(1, narrow ? 1.1 : 0.96, fly), lifted * 3));
    write(ticket, "opacity", (seg(t, -1.6, -1.52, linear) * (1 - seg(t, -0.98, -0.8))).toFixed(3));
    write(ticket, "--lift", lifted.toFixed(3));
    const toFan = seg(t, 0.02, 0.8);
    const fanned = free[0]!(clamp(t, 0, 2));
    write(task, "visibility", unfold > 0 && t < TURN[1] ? "visible" : "hidden");
    write(task, "transform", pose((toFan > 0 ? fanned.x : P.task.x) * u, (toFan > 0 ? fanned.y : P.task.y) * u, (toFan > 0 ? (fanned.s / cardScale) * P.task.s : P.task.s) * u, toFan > 0 ? fanned.r : 0, 0, 90 * seg(t, TURN[0], TURN[1], (k) => k * k)));
    write(task, "--shown", unfold.toFixed(3));
    write(task, "opacity", seg(t, -1.02, -0.85).toFixed(3));

    // The sheets of card behind it all.
    const pull = 1 - seg(t, -2.9, -2.3);
    for (const [name, run, near2] of [["under", cardUnder, 14], ["over", cardOver, 26]] as const) {
      const spot = run(t);
      const rise = (1 - seg(intro, 0, 0.55, arrive)) * 220;
      write(planes[name], "transform", pose((spot.x - lean.x * near2 * pull) * u, (spot.y + rise - lean.y * near2 * 0.6 * pull) * u, u, spot.r));
      write(planes[name], "visibility", spot.y > down + 560 ? "hidden" : "visible");
    }
    write(planes.over, "--tab", (seg(t, -2.2, -1.9) * (1 - seg(t, -0.2, 0.1))).toFixed(3));
    for (const [name, run] of Object.entries(rises)) {
      const y = run(t);
      write(planes[name], "transform", `translate3d(0, ${((y - top) * u).toFixed(1)}px, 0)`);
      write(planes[name], "visibility", y >= down - 0.5 ? "hidden" : "visible");
    }
    // Only the front one casts a shadow, or five of them would add up to a dark band.
    DAYS.forEach((day, index) => {
      const next = DAYS[index + 1];
      write(planes[day.short], "--cast", next ? (1 - seg(t, next.from + 0.4, next.from + 0.62)).toFixed(2) : "1");
    });

    // The evening comes up from below, sunset first, and goes back down as morning.
    write(night, "transform", `translate3d(0, ${((1 - night01) * 100).toFixed(2)}%, 0)`);
    write(night, "visibility", night01 > 0 ? "visible" : "hidden");
    write(page, "data-night", night01 > 0.84 ? "true" : "");
    write(page, "--night", clamp((night01 - 0.6) / 0.25).toFixed(3));

    // The header steps aside while the class goes past it.
    write(header, "opacity", (1 - seg(t, 17.2, 17.35) * (1 - seg(t, 17.85, 18.0))).toFixed(3));

    // The words of the page.
    lines.forEach((line, index) => {
      const caption = captions[index]!;
      const [from, to, end, gone] = line.at;
      const visible = p > from && p < gone;
      write(caption, "visibility", visible ? "visible" : "hidden");
      if (!visible) return;
      const k = clamp((p - from) / (to - from));
      const spans = captionWords[index]!;
      const count = spans.length;
      spans.forEach((span, place) => {
        const mine = clamp(k * (count + 4) - place, 0, 4) / 4;
        write(span, "--w", mine.toFixed(3));
      });
      write(caption, "opacity", (1 - seg(p, end, gone, linear)).toFixed(3));
    });
    const heroGone = seg(t, OPENS + 0.12, OPENS + 0.6);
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
