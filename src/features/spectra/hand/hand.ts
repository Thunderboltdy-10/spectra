"use client";

import { layerRoot } from "@/components/ui/layer-root";
import { getSpectraMotionSnapshot } from "../motion/motion-level";
import { markCause } from "../life/use-life";
import { bandScroll, HAND_PACE, inRect, reachMs, reachPoint, springStep, type Point, type Spring } from "./motion";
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

export type HandLook = { name: string; /** Someone else's AI wears its owner's colour. */ color?: string };
type Mode = "point" | "drag" | "write";
export type Reached = "there" | "unseen" | "dropped";

/** The hand leaves this long after its last act. */
const REST_MS = 900;
const PRESS_MS = 105 / HAND_PACE + 45;
/** What is on top is asked for this often between moves; it is the one costly read. */
const COVER_EVERY_MS = 90;

let watchedActor: string | null = null;
/** Whose work the person is watching: only that hand may move the page. */
export function setWatchedHand(actorId: string | null) {
  watchedActor = actorId;
  scrollers.clear();
  if (actorId) wake();
}

const hands = new Map<string, Hand>();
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
function follow(place: Place, point: Point, dt: number) {
  const still = getSpectraMotionSnapshot().reduced;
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

const ARROW =
  '<svg viewBox="0 0 22 24" aria-hidden="true"><defs><linearGradient id="spectra-hand-ink" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#e5588a"/><stop offset=".45" stop-color="#7c5cf0"/><stop offset="1" stop-color="#3aa7d8"/></linearGradient></defs><path d="M3 2 L19 12.2 L11.4 13.8 L7.6 21 Z" stroke="#fff" stroke-width="1.7" stroke-linejoin="round"/></svg>';

export class Hand {
  private body: HTMLElement | null = null;
  private caret: HTMLElement | null = null;
  private tag: HTMLElement | null = null;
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
  private nameTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    readonly actorId: string,
    private look: HandLook,
  ) {}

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
    // Writing on from where it is, is not a trip.
    if (mode === "write" && this.caretAt && distance < 240) {
      this.setMode("write");
      wake();
      return Promise.resolve("there");
    }
    this.setMode("point");
    this.at = start;
    // Inside an artifact it says it once, as it comes in; from then on it is among the words.
    if (distance > 150 && mode === "point" && !spot.height && (place.element || !from)) this.introduce();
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

  /** Its work here is done: it stays a moment, then goes. */
  rest(ms = REST_MS) {
    clearTimeout(this.restTimer);
    this.restTimer = setTimeout(() => this.leave(), ms);
  }

  leave() {
    clearTimeout(this.restTimer);
    clearTimeout(this.nameTimer);
    this.release();
    this.reach?.done("dropped");
    this.reach = null;
    this.place = null;
    this.key = null;
    this.show(false);
    const { body, caret } = this;
    this.body = this.caret = this.tag = null;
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
    const spot = place.read();
    if (!spot) {
      this.show(false);
      this.reach?.done("unseen");
      return true;
    }
    if (watchedActor === this.actorId) follow(place, spot.point, dt);
    if (this.reach) {
      const t = Math.min(1, (now - this.reach.startedAt) / this.reach.duration);
      this.at = reachPoint(this.reach.from, spot.point, t);
      this.show(this.visible(spot, now) || (watchedActor === this.actorId && t < 1));
      this.move();
      if (t >= 1) this.reach.done(this.seen ? "there" : "unseen");
      return true;
    }
    const seen = this.visible(spot, now);
    this.show(seen);
    if (this.mode === "write") {
      const height = Math.max(12, spot.height ?? 18);
      const same = this.caretAt && Math.abs(this.caretAt.y - spot.point.y) < 6 && !getSpectraMotionSnapshot().reduced;
      // Along a line it glides with the words; a new line is a new place.
      this.caretAt = same ? { x: this.caretAt!.x + (spot.point.x - this.caretAt!.x) * Math.min(1, dt * 32), y: spot.point.y } : spot.point;
      this.at = this.caretAt;
      this.caret.style.height = `${height}px`;
      this.caret.style.transform = `translate3d(${this.caretAt.x}px, ${this.caretAt.y - height / 2}px, 0)`;
    } else {
      // On its target it moves with it: a page scrolled by the person carries it along.
      const ease = this.mode === "drag" && this.at ? Math.min(1, dt * 26) : 1;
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
    this.caret.dataset.shown = String(seen && this.mode === "write");
  }

  private move() {
    if (!this.body || !this.at) return;
    this.body.style.transform = `translate3d(${this.at.x - 3}px, ${this.at.y - 2}px, 0)`;
    this.body.dataset.side = this.at.x > window.innerWidth - 110 ? "left" : "right";
  }

  /** It says who it is while it crosses the page, never while it is over words. */
  private introduce() {
    if (!this.body) return;
    this.body.dataset.named = "";
    clearTimeout(this.nameTimer);
    this.nameTimer = setTimeout(() => {
      if (this.body) delete this.body.dataset.named;
    }, 1_100 / HAND_PACE + 300);
  }

  private ensure() {
    if (this.body?.isConnected) return;
    this.body = document.createElement("div");
    this.body.className = "spectra-hand";
    this.body.setAttribute("aria-hidden", "true");
    this.body.dataset.shown = "false";
    this.body.dataset.actor = this.actorId;
    this.body.innerHTML = `${ARROW}<i></i><span></span>`;
    this.tag = this.body.querySelector("span");
    this.caret = document.createElement("div");
    this.caret.className = "spectra-hand-caret";
    this.caret.setAttribute("aria-hidden", "true");
    this.caret.dataset.shown = "false";
    this.dress();
    layerRoot().append(this.caret, this.body);
  }

  private dress() {
    if (!this.body || !this.caret) return;
    if (this.tag) this.tag.textContent = this.look.name;
    for (const element of [this.body, this.caret]) {
      if (this.look.color) element.style.setProperty("--hand-ink", this.look.color);
      else element.style.removeProperty("--hand-ink");
      element.toggleAttribute("data-other", Boolean(this.look.color));
    }
  }
}

/** Where a hand sets out from the first time: Spectra's own light in the island. */
function homePoint(): Point | null {
  const box = document.querySelector<HTMLElement>("[data-island-home]")?.getBoundingClientRect();
  return box?.width ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : null;
}

/** The hand of one actor, made the first time it does something. */
export function handOf(actorId: string, look: HandLook = { name: "Spectra" }): Hand {
  let hand = hands.get(actorId);
  if (!hand) {
    hand = new Hand(actorId, look);
    hands.set(actorId, hand);
  } else if (look.color || look.name !== "Spectra") hand.setLook(look);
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
  scrollers.clear();
}
