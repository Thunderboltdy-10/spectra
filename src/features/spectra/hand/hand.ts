"use client";

import { layerRoot } from "@/components/ui/layer-root";
import { getSpectraMotionSnapshot } from "../motion/motion-level";
import { markCause } from "../life/use-life";
import { bandScroll, HAND_PACE, inRect, reachMs, reachPoint, springStep, type Point, type Spring } from "./motion";
import { pannedOf, panning, panTo } from "./pan";
import type { Place, Spot } from "./place";

/*
 * Spectra's cursor: one body per actor, for everything it does. It points and
 * presses on any page, becomes a caret where it writes, and is drawn only where
 * the person can really see that place.
 *
 * It is a drawing. It never focuses, scrolls, clicks or selects, so whatever it
 * does the person's own pointer, caret, menus and page stay theirs. The one
 * exception is asked for: while they watch (watch.ts), the page follows it.
 *
 * Positions are read from the page and written to the DOM on each frame; React
 * is not involved, so a busy page never makes the cursor stutter.
 */

export type HandLook = { name: string; /** Whose colour it wears (collaboration/signature.ts); without one, this person's own. */ color?: string };
type Mode = "point" | "drag" | "write";
export type Reached = "there" | "unseen" | "dropped";

/** The hand leaves this long after its last act. */
const REST_MS = 900;
/** With nothing to do for this long, it has finished here for now. */
const IDLE_MS = 250;
const PRESS_MS = 105 / HAND_PACE + 45;
/** What is on top is asked for this often between moves; it is the one costly read. */
const COVER_EVERY_MS = 90;
/** The page is brought to where the cursor is going within this long. */
const SCROLL_MS = 2_600;

let watchedActor: string | null = null;
/** Whose work the person is watching: only that hand may move the page. */
export function setWatchedHand(actorId: string | null) {
  watchedActor = actorId;
  scrollers.clear();
  if (actorId) wake();
}

const hands = new Map<string, Hand>();
/** Tasks still going: their hands stay where they last worked while Spectra thinks, and go on from there. */
const working = new Set<string>();
export function atWork(actorId: string, on: boolean) {
  if (on) working.add(actorId);
  else working.delete(actorId);
}
/** Whether a task of this person's own is still going. */
export const isAtWork = (actorId: string) => working.has(actorId);
type Camera = { y: Spring; x: Spring; wantY: number; wantX: number };
const scrollers = new Map<HTMLElement, Camera>();
let frame = 0;
let last = 0;

function wake() {
  if (frame || typeof requestAnimationFrame !== "function") return;
  last = performance.now();
  frame = requestAnimationFrame(tick);
}

function tick(now: number) {
  const dt = Math.max(0, (now - last) / 1000);
  last = now;
  let busy = false;
  for (const hand of [...hands.values()]) busy = hand.draw(now, dt) || busy;
  frame = busy ? requestAnimationFrame(tick) : 0;
}

/** Keeps what a watched hand works on in the calm band of everything that scrolls it. */
function follow(place: Place, point: Point, dt: number, idle: boolean) {
  const still = getSpectraMotionSnapshot().reduced;
  const on = place.on?.();
  const board = pannedOf(on);
  if (board && !idle) panTo(board, on!, dt, still);
  let depth = 0;
  for (let scroller = place.scroller?.() ?? null; scroller && depth < 4; depth += 1) {
    const box = scroller.getBoundingClientRect();
    let camera = scrollers.get(scroller);
    if (!camera) {
      camera = { y: { at: scroller.scrollTop, velocity: 0 }, x: { at: scroller.scrollLeft, velocity: 0 }, wantY: scroller.scrollTop, wantX: scroller.scrollLeft };
      scrollers.set(scroller, camera);
    }
    // Something else moved it (a page landing on its place): go on from there.
    if (Math.abs(scroller.scrollTop - camera.y.at) > 2) camera.y = { at: scroller.scrollTop, velocity: 0 };
    if (Math.abs(scroller.scrollLeft - camera.x.at) > 2) camera.x = { at: scroller.scrollLeft, velocity: 0 };
    const maxY = scroller.scrollHeight - scroller.clientHeight;
    const maxX = scroller.scrollWidth - scroller.clientWidth;
    if (maxY > 1) {
      const focus = point.y - box.top + scroller.scrollTop;
      camera.wantY = bandScroll(camera.wantY, focus, scroller.clientHeight, maxY);
      camera.y = still ? { at: camera.wantY, velocity: 0 } : springStep(camera.y, camera.wantY, dt);
      if (Math.abs(camera.y.at - scroller.scrollTop) > 0.4) scroller.scrollTop = camera.y.at;
      camera.y.at = Math.abs(scroller.scrollTop - camera.y.at) < 1.5 ? camera.y.at : scroller.scrollTop;
    }
    if (maxX > 1) {
      const across = point.x - box.left;
      if (across < 40 || across > scroller.clientWidth - 60) camera.wantX = Math.max(0, Math.min(maxX, across + scroller.scrollLeft - scroller.clientWidth / 2));
      camera.x = still ? { at: camera.wantX, velocity: 0 } : springStep(camera.x, camera.wantX, dt);
      if (Math.abs(camera.x.at - scroller.scrollLeft) > 0.4) scroller.scrollLeft = camera.x.at;
      camera.x.at = Math.abs(scroller.scrollLeft - camera.x.at) < 1.5 ? camera.x.at : scroller.scrollLeft;
    }
    let up: HTMLElement | null = scroller.parentElement;
    while (up && !(up.scrollHeight > up.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(up).overflowY))) up = up.parentElement;
    scroller = up;
  }
}

/** The nearest point of what shows, a little in from its edge. */
const within = ({ x, y }: Point, { left, top, right, bottom }: Spot["clip"]): Point => ({
  x: Math.max(Math.min(left + 24, right), Math.min(x, right - 24)),
  y: Math.max(Math.min(top + 24, bottom), Math.min(y, bottom - 24)),
});

/** Full and round at its corners, with the point it presses with at 3, 2. */
const ARROW =
  '<svg viewBox="0 0 26 27" aria-hidden="true"><path d="M3.3 4.7 C2.7 2.9 4 1.7 5.7 2.4 L22.6 9.2 C24.7 10.1 24.6 12.9 22.5 13.6 L17.2 15.4 C16.4 15.7 15.9 16.2 15.6 17 L13.4 23 C12.6 25.1 9.8 25.1 9.1 23 Z" stroke-width="2" stroke-linejoin="round"/></svg>';

export class Hand {
  private body: HTMLElement | null = null;
  private caret: HTMLElement | null = null;
  private carried: HTMLElement | null = null;
  private place: Place | null = null;
  private mode: Mode = "point";
  private key: string | null = null;
  private at: Point | null = null;
  private reach: { from: Point; startedAt: number; duration: number; done: (how: Reached) => void } | null = null;
  private seen = false;
  private covered = false;
  private coverAt = 0;
  private coverPoint: Point | null = null;
  private caretAt: Point | null = null;
  private restTimer: ReturnType<typeof setTimeout> | undefined;
  /** The board it works on. What it made there is drawn anew once it is saved, so it can't be asked for the board then. */
  private board: Element | null = null;
  private nameWidth = 90;
  /** Since when it has had nothing to do. */
  private idleAt = 0;

  constructor(
    readonly actorId: string,
    private look: HandLook,
  ) {}

  get goesBy() {
    return this.look.name;
  }

  setLook(look: HandLook) {
    if (look.name === this.look.name && look.color === this.look.color) return;
    this.look = look;
    this.dress();
  }

  /** The place it works in now; asking again for the same `key` only refreshes where that is. */
  aim(key: string, place: Place, mode: Mode = "point", quick = 1): Promise<Reached> {
    if (this.key === key && this.place) {
      this.place = place;
      this.stay();
      // Still on its way: it arrives as what it set out to be.
      if (!this.reach) this.setMode(mode);
      return Promise.resolve(this.seen ? "there" : "unseen");
    }
    this.key = key;
    this.release();
    // It may have left the page between two presses: it is drawn again from here on.
    const other = hands.get(this.actorId);
    if (other !== this) {
      other?.leave();
      hands.set(this.actorId, this);
    }
    this.reach?.done("dropped");
    this.reach = null;
    this.ensure();
    const from = this.mode === "write" && this.caretAt ? this.caretAt : this.at;
    this.place = place;
    this.coverAt = 0;
    this.stay();
    const spot = place.read();
    const watched = watchedActor === this.actorId;
    // Nothing to point at here, and nobody asked to be taken there: the cursor is not shown.
    if (!spot || (!watched && !this.visible(spot, performance.now(), true))) {
      this.setMode(mode);
      this.show(false);
      wake();
      return Promise.resolve("unseen");
    }
    const start = from ?? homePoint() ?? { x: spot.point.x + 34, y: spot.point.y + 42 };
    const distance = Math.hypot(spot.point.x - start.x, spot.point.y - start.y);
    // Writing on from where it is, on the next line or over the words it holds, is not a trip.
    const on = mode === "write" && (this.mode === "drag" || (this.caretAt && (distance < 240 || Math.abs(spot.point.y - start.y) < 140)));
    if (on || (from && distance < 14)) {
      this.setMode(mode);
      wake();
      return Promise.resolve("there");
    }
    this.setMode("point");
    this.at = start;
    const duration = getSpectraMotionSnapshot().reduced ? 1 : reachMs(distance, spot.height ? 14 : (spot.size ?? 24), quick);
    if (place.element) place.element.dataset.spectraHand = "near";
    return new Promise((resolve) => {
      this.reach = {
        from: start,
        startedAt: performance.now(),
        duration,
        done: (how) => {
          this.reach = null;
          if (how === "there") this.setMode(mode);
          resolve(how);
        },
      };
      wake();
    });
  }

  /** Presses what it points at. The control only looks pressed: what it does already happened, or is done by the caller. */
  async press(): Promise<void> {
    const element = this.place?.element;
    if (!this.body || !this.seen) return;
    this.stay();
    if (this.at) markCause([this.at.x, this.at.y]);
    this.body.dataset.down = "";
    if (element) element.dataset.spectraHand = "down";
    await new Promise((resolve) => setTimeout(resolve, PRESS_MS));
    delete this.body?.dataset.down;
    if (element?.dataset.spectraHand === "down") delete element.dataset.spectraHand;
  }

  /** What it takes along while it drags, worded as it is when a person drags it. */
  carry(label: string | null) {
    this.carried?.remove();
    this.carried = null;
    if (!label || !this.body) return;
    const chip = document.createElement("b");
    const name = document.createElement("em");
    name.textContent = label;
    chip.append(name, "move");
    this.body.append(chip);
    this.carried = chip;
  }

  /** On its way, or the page is still being brought to where it works. */
  get arriving() {
    if (document.visibilityState === "hidden") return false;
    if (this.reach) return true;
    if (watchedActor !== this.actorId || !this.place) return false;
    const spot = this.place.read();
    if (spot && !inRect(spot.point, spot.clip)) return true;
    // Nothing is picked up or changed on a page that is still moving.
    return this.mode !== "write" && this.pageMoves();
  }

  /** What it works on is still being brought to its place. */
  private pageMoves() {
    if (!this.place) return false;
    const scroller = this.place.scroller?.();
    const camera = scroller ? scrollers.get(scroller) : undefined;
    return Boolean(camera && Math.abs(camera.wantY - camera.y.at) > 6) || panning(this.board?.isConnected ? this.board : pannedOf(this.place.on?.()));
  }

  /** Whether the person can see it where it is now. */
  get visibleNow() {
    return this.seen;
  }

  get point(): Point | null {
    return this.at;
  }

  /** As `rest`, unless it has gone on to something else since it was at `key`. */
  restAt(key: string, ms?: number) {
    if (this.key === key) this.rest(ms);
  }

  /** Its work here is done: it stays until the next thing it does, or, with its task over, a moment. */
  rest(ms = REST_MS, done = true) {
    clearTimeout(this.restTimer);
    if (done) this.idleAt ||= performance.now();
    if (working.has(this.actorId)) return;
    // Not while the page it leaves is still on its way.
    const go = () => {
      if (watchedActor === this.actorId && document.visibilityState !== "hidden" && this.pageMoves()) this.restTimer = setTimeout(go, 200);
      else this.leave();
    };
    this.restTimer = setTimeout(go, ms);
  }

  leave() {
    clearTimeout(this.restTimer);
    this.release();
    this.reach?.done("dropped");
    this.reach = null;
    this.place = null;
    this.board = null;
    this.key = null;
    this.show(false);
    const { body, caret } = this;
    this.body = this.caret = this.carried = null;
    this.at = this.caretAt = null;
    hands.delete(this.actorId);
    setTimeout(() => {
      body?.remove();
      caret?.remove();
    }, 220);
  }

  /** One frame. False once there is nothing to keep drawing. */
  draw(now: number, dt: number): boolean {
    const { place } = this;
    if (!place || !this.body || !this.caret) return false;
    let read = place.read();
    const watched = watchedActor === this.actorId;
    // The page is moved first, so the cursor is drawn where its place is now.
    const idle = this.idleAt > 0 && now - this.idleAt > IDLE_MS;
    if (read) this.board = pannedOf(place.on?.()) ?? (idle ? this.board : null);
    // With nothing more to do there for now, all of the board is shown.
    if (watched && idle && this.board?.isConnected) panTo(this.board, this.board, dt, getSpectraMotionSnapshot().reduced, true);
    if (read && watched) {
      follow(place, read.point, dt, idle);
      read = place.read();
    }
    // The page is on its way to it: until then the cursor waits at the edge it comes in from.
    const away = Boolean(read) && watched && !inRect(read!.point, read!.clip);
    const spot = away ? { ...read!, point: within(read!.point, read!.clip) } : read;
    if (!spot) {
      this.reach?.done("unseen");
      // What it pressed has closed or gone: watched, it waits right there for what comes next.
      if (watchedActor === this.actorId && this.at && this.at.x < window.innerWidth && this.at.y < window.innerHeight && this.at.x > 0 && this.at.y > 0) {
        // In the middle of writing it stays the caret: the next line is about to be there.
        if (this.mode !== "write" || !this.caretAt) this.setMode("point");
        this.show(true);
        this.move();
      } else this.show(false);
      return true;
    }
    if (this.reach) {
      const t = Math.min(1, (now - this.reach.startedAt) / this.reach.duration);
      this.at = reachPoint(this.reach.from, spot.point, t);
      this.show(this.visible(spot, now) || (watchedActor === this.actorId && t < 1));
      this.move();
      if (t >= 1 && !(away && now - this.reach.startedAt < SCROLL_MS)) this.reach.done(this.seen ? "there" : "unseen");
      return true;
    }
    const seen = this.visible(spot, now) && !(away && this.mode === "write");
    this.show(seen);
    if (this.mode === "write") {
      const height = Math.max(12, spot.height ?? 18);
      const same = this.caretAt && Math.abs(this.caretAt.y - spot.point.y) < 6 && !getSpectraMotionSnapshot().reduced;
      // Along a line it glides with the words; a new line is a new place.
      this.caretAt = same ? { x: this.caretAt!.x + (spot.point.x - this.caretAt!.x) * Math.min(1, dt * 32), y: spot.point.y } : spot.point;
      this.at = this.caretAt;
      this.caret.style.height = `${height}px`;
      this.caret.style.transform = `translate3d(${this.caretAt.x}px, ${this.caretAt.y - height / 2}px, 0)`;
      this.show(seen);
    } else {
      // On its target it moves with it: a page scrolled by the person carries it along.
      const ease = this.at && (this.mode === "drag" || spot.glides) ? Math.min(1, dt * (spot.glides ? 16 : 26)) : 1;
      this.at = this.at && ease < 1 ? { x: this.at.x + (spot.point.x - this.at.x) * ease, y: this.at.y + (spot.point.y - this.at.y) * ease } : spot.point;
    }
    this.move();
    return true;
  }

  private visible(spot: Spot, now: number, fresh = false) {
    if (document.visibilityState === "hidden" || !inRect(spot.point, spot.clip)) return false;
    const moved = !this.coverPoint || Math.hypot(this.coverPoint.x - spot.point.x, this.coverPoint.y - spot.point.y) > 3;
    if (fresh || moved || now - this.coverAt > COVER_EVERY_MS) {
      this.coverAt = now;
      this.coverPoint = spot.point;
      this.covered = this.place?.covered(spot.point) ?? false;
    }
    return !this.covered;
  }

  private stay() {
    this.idleAt = 0;
    clearTimeout(this.restTimer);
  }

  private release() {
    const element = this.place?.element;
    if (element?.dataset.spectraHand) delete element.dataset.spectraHand;
  }

  private setMode(mode: Mode) {
    if (mode !== "write") this.caretAt = null;
    this.mode = mode;
    if (!this.body || !this.caret) return;
    if (mode === "drag") this.body.dataset.down = "";
    else if (this.body.dataset.down !== undefined) delete this.body.dataset.down;
    this.show(this.seen);
  }

  private show(seen: boolean) {
    this.seen = seen;
    if (!this.body || !this.caret) return;
    this.body.dataset.shown = String(seen && this.mode !== "write");
    // Not before it has been put where it writes.
    this.caret.dataset.shown = String(seen && this.mode === "write" && Boolean(this.caretAt));
  }

  private move() {
    if (!this.body || !this.at) return;
    this.body.style.transform = `translate3d(${this.at.x - 3}px, ${this.at.y - 2}px, 0)`;
    const side = this.at.x > window.innerWidth - this.nameWidth - 30 ? "left" : "right";
    this.body.dataset.side = side;
    if (this.caret) this.caret.dataset.side = side;
  }

  private ensure() {
    if (this.body?.isConnected) return;
    this.body = document.createElement("div");
    this.body.className = "spectra-hand";
    this.body.setAttribute("aria-hidden", "true");
    this.body.dataset.shown = "false";
    this.body.dataset.actor = this.actorId;
    this.body.innerHTML = `${ARROW}<i></i><span></span>`;
    this.caret = document.createElement("div");
    this.caret.className = "spectra-hand-caret";
    this.caret.setAttribute("aria-hidden", "true");
    this.caret.dataset.shown = "false";
    this.caret.innerHTML = "<span></span>";
    this.dress();
    layerRoot().append(this.caret, this.body);
  }

  private dress() {
    if (!this.body || !this.caret) return;
    // Known without measuring: about seven pixels a letter at its size.
    this.nameWidth = Math.min(180, this.look.name.length * 7 + 14);
    for (const element of [this.body, this.caret]) {
      element.querySelector("span")!.textContent = this.look.name;
      if (this.look.color) element.style.setProperty("--hand-ink", this.look.color);
      else element.style.removeProperty("--hand-ink");
    }
  }
}

/** Where a hand sets out from the first time: Spectra's own light in the island. */
function homePoint(): Point | null {
  const box = document.querySelector<HTMLElement>("[data-island-home]")?.getBoundingClientRect();
  return box?.width ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : null;
}

/** An initial alone names nobody. */
const firstName = (name: string) => {
  const first = name.trim().split(/\s+/)[0] ?? "";
  return first.length > 1 ? first : name.trim();
};
/** Whose AI it is, the same for everyone who sees it: "Pablo's AI", or the assistant's own name in its place. */
export const aiName = (owner: string | null | undefined, assistant?: string) => {
  const first = firstName(owner ?? "");
  return first ? `${first}'s ${assistant ?? "AI"}` : (assistant ?? "Your AI");
};
export const personName = (name: string) => firstName(name) || "Someone";

let ownName: string | null = null;
/** Whose page this is, for the name their own AI goes by. */
export function setOwnName(name: string | null) {
  if (name === ownName) return;
  const before = aiName(ownName);
  ownName = name;
  for (const hand of hands.values()) if (hand.goesBy === before) hand.setLook({ name: aiName(name) });
}
export const ownAiLook = (assistant?: string): HandLook => ({ name: aiName(ownName, assistant) });

/** The hand of one actor, made the first time it does something. */
export function handOf(actorId: string, look?: HandLook): Hand {
  let hand = hands.get(actorId);
  if (!hand) {
    hand = new Hand(actorId, look ?? ownAiLook());
    hands.set(actorId, hand);
  } else if (look) hand.setLook(look);
  return hand;
}

/** The actor's hand when it has one out. */
export const handOut = (actorId: string) => hands.get(actorId);

export function releaseHand(actorId: string) {
  hands.get(actorId)?.rest(500);
}

/** Tests only. */
export function __resetHands() {
  for (const hand of [...hands.values()]) hand.leave();
  if (frame) cancelAnimationFrame(frame);
  frame = 0;
  watchedActor = null;
  working.clear();
  scrollers.clear();
}
