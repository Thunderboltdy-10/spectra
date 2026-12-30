import { OBJECT_ATTRIBUTE } from "@/components/ui/spectra-targets";
import { openingAfterThem } from "../collaboration/follow";
import { act } from "../hand/acting";
import { nameOn } from "../hand/find";
import { aiName, handOf, handOut, personName, type HandLook } from "../hand/hand";
import { drawn, placeIn, type Place } from "../hand/place";
import type { PlaceFrame, RoomKey } from "./place-room";

/*
 * What people point at in a shared place, both ways (docs/design/LIFE.md,
 * "Spectra's cursor"). It is always a thing: a card, a row, a part of a work,
 * by its id and where on it. So everyone sees it on that thing on their own
 * page, however theirs is sorted, sized or scrolled, and a thing that isn't on
 * their page has nothing to be drawn on.
 *
 * What someone keeps to themselves is never said: over it their cursor stays
 * where it last was for the others.
 */

/** A part of a page that has no id of its own (`data-place-part="next"`). */
const PART = "data-place-part";
const SOURCE = "data-work-source";
const THINGS = `[${OBJECT_ATTRIBUTE}], [${SOURCE}], [${PART}]`;
/** Moved this far with the button down, it is being dragged. */
const DRAGS_AFTER = 6;
/** Something that is not on this page yet is looked for again this often. */
const LOOK_EVERY_MS = 300;
/** A person stopping to think is still there: they go when they leave the place. */
const PERSON_STAYS_MS = 600_000;
const AI_STAYS_MS = 5_000;
/** Someone who pressed a thing this long before they went, went into it. */
const WENT_IN_MS = 2_500;
/** What a press opened beside the page is looked for this often, for that long. */
const OPENS_EVERY_MS = 150;
const OPENS_FOR_MS = 8_000;
/** What the address calls the thing that is open. */
const OPENED_BY = ["artifactId", "nodeId", "folder", "shared"];

const unit = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 1000) / 1000;

/** Whether the others in the room may know this is here. */
function forTheOthers(thing: Element, room: RoomKey) {
  const shared = thing.closest("[data-shared-with]")?.getAttribute("data-shared-with");
  if (shared === "nobody") return false;
  if (!room.startsWith("space:")) return true;
  // In a space it is the other way round: a thing is its owner's alone until it is shared.
  return shared === "space" || shared === room || thing.hasAttribute(PART);
}

export function idsOf(thing: Element): string[] {
  const part = thing.getAttribute(PART);
  return [...new Set([thing.getAttribute(OBJECT_ATTRIBUTE), thing.getAttribute(SOURCE), part && `part:${part}`].filter((id): id is string => Boolean(id)))];
}

/** The thing under a point of the page, as the others may be told of it. */
export function frameAt(target: Element | null, x: number, y: number, surface: Element, room: RoomKey): PlaceFrame | null {
  const thing = target?.closest(THINGS);
  if (!thing || !surface.contains(thing) || !forTheOthers(thing, room)) return null;
  const on = idsOf(thing);
  const box = thing.getBoundingClientRect();
  if (!on.length || !box.width || !box.height) return null;
  return { on, x: unit((x - box.left) / box.width), y: unit((y - box.top) / box.height) };
}

const inQuotes = (id: string) => id.replace(/["\\]/g, "\\$&");

/** The same thing on this page. */
export function thingFor(ids: readonly string[], surface: ParentNode): HTMLElement | null {
  let hidden: HTMLElement | null = null;
  for (const id of ids) {
    const quoted = inQuotes(id);
    const selector = id.startsWith("part:") ? `[${PART}="${inQuotes(id.slice(5))}"]` : `[${OBJECT_ATTRIBUTE}="${quoted}"], [${SOURCE}="${quoted}"]${id.includes(":") ? "" : `, [${OBJECT_ATTRIBUTE}$=":${quoted}"]`}`;
    for (const thing of surface.querySelectorAll<HTMLElement>(selector)) {
      if (drawn(thing)) return thing;
      hidden ??= thing;
    }
  }
  return hidden;
}

/** Whether one of these is what this page has open now: an artifact, or a folder gone into. */
function isOpen(ids: readonly string[]) {
  const asked = new URLSearchParams(window.location.search);
  const open = OPENED_BY.map((name) => asked.get(name)).filter(Boolean);
  return ids.some((id) => open.some((one) => id === one || id.endsWith(`:${one}`)));
}

/** Tells what this person points at, presses and drags in a place, as they do it. */
export function watchOwnPointer(surface: HTMLElement, room: RoomKey, say: (frame: PlaceFrame) => void) {
  let last: PlaceFrame | null = null;
  let presses = 0;
  let opened = 0;
  let opening: ReturnType<typeof setInterval> | undefined;
  let check: (() => boolean) | null = null;
  let down: { x: number; y: number; id: string | undefined } | null = null;
  let dragged: string | undefined;
  const tell = (frame: PlaceFrame | null) => {
    if (!frame) return;
    last = { ...frame, ...(presses ? { n: presses } : {}), ...(opened ? { o: opened } : {}), ...(dragged ? { d: dragged } : {}) };
    say(last);
  };
  const at = (event: MouseEvent) => {
    // While something is dragged the pointer belongs to it, so the page is asked what is under it.
    const target = dragged ? document.elementFromPoint(event.clientX, event.clientY) : (event.target as Element | null);
    return frameAt(target, event.clientX, event.clientY, surface, room);
  };
  const move = (event: PointerEvent) => {
    if (event.pointerType === "touch") return;
    if (down && !event.buttons) end();
    if (down?.id && !dragged && Math.hypot(event.clientX - down.x, event.clientY - down.y) > DRAGS_AFTER) dragged = down.id;
    tell(at(event));
  };
  const press = (event: PointerEvent) => {
    if (event.button) return;
    const frame = at(event);
    down = { x: event.clientX, y: event.clientY, id: frame?.on[0]?.startsWith("part:") ? undefined : frame?.on[0] };
    if (!frame) return;
    presses += 1;
    tell(frame);
    opens(frame, presses);
  };
  // Opened beside this page, they are still here: whoever watches them is told to open it too.
  const opens = (frame: PlaceFrame, press: number) => {
    clearInterval(opening);
    check = null;
    if (isOpen(frame.on)) return;
    const until = Date.now() + OPENS_FOR_MS;
    check = () => {
      const now = isOpen(frame.on);
      if (!now && Date.now() < until) return false;
      clearInterval(opening);
      check = null;
      if (!now) return false;
      opened = press;
      tell(frame);
      return true;
    };
    opening = setInterval(check, OPENS_EVERY_MS);
  };
  const end = () => {
    down = null;
    if (!dragged) return;
    dragged = undefined;
    if (last) tell({ on: last.on, x: last.x, y: last.y });
  };
  // A thing carried out to the rail or the island is the browser's to move: its pointer says nothing until it is dropped.
  const start = (event: DragEvent) => {
    dragged = frameAt(event.target as Element | null, event.clientX, event.clientY, surface, room)?.on[0];
  };
  const over = (event: DragEvent) => tell(frameAt(event.target as Element | null, event.clientX, event.clientY, surface, room));
  const focus = (event: FocusEvent) => {
    const target = event.target as Element | null;
    if (!target?.matches(":focus-visible")) return;
    const box = target.getBoundingClientRect();
    tell(frameAt(target, box.left + Math.min(box.width / 2, 110), box.top + box.height / 2, surface, room));
  };
  const listen = { passive: true } as const;
  surface.addEventListener("pointermove", move, listen);
  surface.addEventListener("pointerdown", press, listen);
  surface.addEventListener("dragstart", start, listen);
  surface.addEventListener("dragover", over, listen);
  surface.addEventListener("focusin", focus, listen);
  window.addEventListener("pointerup", end, listen);
  window.addEventListener("pointercancel", end, listen);
  window.addEventListener("dragend", end, listen);
  // A drag begun here goes on past the edge of the page, and back.
  const beyond = (event: PointerEvent) => dragged && !surface.contains(event.target as Node) && move(event);
  window.addEventListener("pointermove", beyond, listen);
  const stop = () => {
    clearInterval(opening);
    surface.removeEventListener("pointermove", move);
    surface.removeEventListener("pointerdown", press);
    surface.removeEventListener("dragstart", start);
    surface.removeEventListener("dragover", over);
    surface.removeEventListener("focusin", focus);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", end);
    window.removeEventListener("dragend", end);
    window.removeEventListener("pointermove", beyond);
  };
  return { stop, /** On the way out: says what was opened, if that is where they go. */ leaving: () => void check?.() };
}

type Shown = { frame: PlaceFrame; place: Place; /** The ids it was last looked for by. */ asked: string; thing: HTMLElement | null; lookedAt: number; pressedAt: number };

/** The others' cursors in a place, drawn where this page has what they point at. */
export class PlaceHands {
  private readonly shown = new Map<string, Shown>();

  constructor(
    private readonly surface: HTMLElement,
    private readonly room: RoomKey,
  ) {}

  /** `ai`: it goes to each thing in turn and presses it; a person's is moved about. */
  show(id: string, look: HandLook, frame: PlaceFrame | null, ai = false) {
    if (!frame) return this.hide(id, 500);
    const before = this.shown.get(id);
    const entry = before ?? this.enter(frame, ai);
    if (!before) this.shown.set(id, entry);
    const pressed = Boolean(frame.n && frame.n > (before?.frame.n ?? 0) && (before || ai));
    const carried = before?.frame.d !== frame.d;
    entry.frame = frame;
    const hand = handOf(id, look);
    const key = ai ? `${this.room}|${frame.on[0]}|${frame.d ?? ""}` : this.room;
    void hand.aim(key, entry.place, frame.d ? "drag" : "point").then((reached) => {
      if (carried) {
        const thing = frame.d ? thingFor([frame.d], this.surface) : null;
        hand.carry(thing ? nameOn(thing) : null);
      }
      if (pressed && reached !== "dropped" && !frame.d) void hand.press();
    });
    if (pressed) entry.pressedAt = Date.now();
    hand.rest(ai ? AI_STAYS_MS : PERSON_STAYS_MS, false);
  }

  /** Someone left. The person watching them goes in after them, if that is where they went. True when they did. */
  left(id: string, watched: boolean): boolean {
    const entry = this.shown.get(id);
    const went = watched && entry && Date.now() - entry.pressedAt < WENT_IN_MS && this.goInto(id);
    this.hide(id, 250);
    return Boolean(went);
  }

  /** Opens what someone being watched has opened, once for each press. */
  goInto(id: string): boolean {
    const entry = this.shown.get(id);
    const into = entry ? this.thing(entry) : null;
    if (!entry || !into) return false;
    entry.pressedAt = 0;
    if (isOpen(entry.frame.on)) return true;
    const opens = into.matches("a, button") ? into : (into.querySelector<HTMLElement>("a[href], button") ?? into);
    openingAfterThem();
    act(() => opens.click());
    return true;
  }

  hide(id: string, ms: number) {
    if (this.shown.delete(id)) handOut(id)?.rest(ms);
  }

  /** Everyone but these. */
  keep(ids: ReadonlySet<string>) {
    for (const id of [...this.shown.keys()]) if (!ids.has(id)) this.hide(id, 250);
  }

  /** Brings what someone points at into view, once. */
  reveal(id: string) {
    const entry = this.shown.get(id);
    if (entry) this.thing(entry)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }

  close() {
    for (const id of [...this.shown.keys()]) this.hide(id, 0);
  }

  /** Looked for again now and then while it isn't on this page: it may still be loading. */
  private thing(entry: Shown) {
    const asked = entry.frame.on.join("|");
    if (entry.asked === asked && entry.thing?.isConnected) return entry.thing;
    const now = performance.now();
    if (entry.asked === asked && now - entry.lookedAt < LOOK_EVERY_MS) return null;
    entry.asked = asked;
    entry.lookedAt = now;
    entry.thing = thingFor(entry.frame.on, this.surface);
    return entry.thing;
  }

  private enter(frame: PlaceFrame, ai: boolean): Shown {
    const entry: Shown = { frame, asked: "", thing: null, lookedAt: 0, pressedAt: 0, place: null as unknown as Place };
    entry.place = placeIn(this.surface, () => {
      const thing = this.thing(entry);
      const box = thing?.getBoundingClientRect();
      if (!thing || !box?.width || !box.height) return null;
      return { on: thing, point: { x: box.left + box.width * entry.frame.x, y: box.top + box.height * entry.frame.y }, size: Math.min(box.width, box.height), glides: !ai };
    });
    return entry;
  }
}

export const lookOf = (name: string, color: string, ai: boolean): HandLook => ({ name: ai ? aiName(name) : personName(name), color });
