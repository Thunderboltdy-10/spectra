import { pickedObjects } from "./clipboard";
import type { PresentationObject, PresentationSlide } from "./model";

/*
 * How things on a slide stand to each other: which is in front, how they line
 * up, and what is held together as one. A group always goes with all it holds.
 */

export type LayerMove = "front" | "forward" | "backward" | "back";
export type AlignMode = "left" | "center" | "right" | "top" | "middle" | "bottom" | "distribute-x" | "distribute-y";

/** From the back to the front. */
export const inOrder = (objects: readonly PresentationObject[]) =>
  objects.map((object, index) => ({ object, index }))
    .sort((left, right) => (left.object.readingOrder ?? left.index) - (right.object.readingOrder ?? right.index) || left.index - right.index)
    .map(({ object }) => object);

const holderOf = (slide: PresentationSlide, object: PresentationObject) =>
  object.parentId ? slide.objects.find((candidate) => candidate.id === object.parentId && candidate.type === "group") : undefined;

const childrenOf = (object: PresentationObject) => (object.content as { childIds?: string[] } | null)?.childIds;

/** The groups an object is in, the outermost first. */
function holdersOf(slide: PresentationSlide, object: PresentationObject) {
  const holders: PresentationObject[] = [];
  for (let holder = holderOf(slide, object); holder && !holders.includes(holder); holder = holderOf(slide, holder)) holders.unshift(holder);
  return holders;
}

/**
 * The group a press on an object takes up: the outermost one, and one deeper
 * with each press more, once the group before it is what is chosen.
 */
export function groupTaken(slide: PresentationSlide, object: PresentationObject, chosenId: string | undefined, pressedAgain: boolean) {
  const chosen = slide.objects.find((candidate) => candidate.id === chosenId);
  const open = new Set(chosen ? holdersOf(slide, chosen) : []);
  if (chosen && pressedAgain) open.add(chosen);
  return holdersOf(slide, object).find((holder) => !open.has(holder));
}

/** What was chosen, without the members of a group that was chosen itself. */
export function leadObjects(slide: PresentationSlide, ids: readonly string[]) {
  const chosen = new Set(ids);
  return inOrder(slide.objects).filter((object) => chosen.has(object.id) && !holdersOf(slide, object).some((holder) => chosen.has(holder.id)));
}

/** Numbers the slide from back to front, each group just behind what it holds. */
function number(slide: PresentationSlide, siblingsOf: (holder: string | undefined, siblings: PresentationObject[]) => PresentationObject[]) {
  const ordered = inOrder(slide.objects);
  const placed: PresentationObject[] = [];
  const place = (holder: string | undefined) => {
    for (const object of siblingsOf(holder, ordered.filter((candidate) => holderOf(slide, candidate)?.id === holder))) {
      if (placed.includes(object)) continue;
      placed.push(object);
      if (object.type === "group") place(object.id);
    }
  };
  place(undefined);
  for (const object of ordered) if (!placed.includes(object)) placed.push(object);
  placed.forEach((object, index) => {
    if (object.readingOrder !== index) object.readingOrder = index;
    if (object.type !== "group") return;
    const childIds = placed.filter((member) => member.parentId === object.id).map((member) => member.id);
    if (childIds.join() !== childrenOf(object)?.join()) object.content = { ...(object.content as Record<string, unknown> | null), childIds };
  });
  slide.accessibility = { ...slide.accessibility, readingOrder: placed.map((object) => object.id) };
}

/** Moves what is chosen through the layers, a member only among the others in its group. */
export function restack(slide: PresentationSlide, ids: readonly string[], move: LayerMove) {
  const chosen = new Set(leadObjects(slide, ids));
  if (!chosen.size) return;
  number(slide, (_holder, siblings) => {
    if (!siblings.some((object) => chosen.has(object))) return siblings;
    const moving = siblings.filter((object) => chosen.has(object)), rest = siblings.filter((object) => !chosen.has(object));
    if (move === "front") return [...rest, ...moving];
    if (move === "back") return [...moving, ...rest];
    const next = [...siblings];
    const swap = (at: number, other: number) => { if (chosen.has(next[at]!) && !chosen.has(next[other]!)) [next[at], next[other]] = [next[other]!, next[at]!]; };
    if (move === "forward") for (let at = next.length - 2; at >= 0; at -= 1) swap(at, at + 1);
    else for (let at = 1; at < next.length; at += 1) swap(at, at - 1);
    return next;
  });
}

/** Lines the chosen objects up with each other, or a single one with the slide. */
export function align(slide: PresentationSlide, ids: readonly string[], mode: AlignMode, slideHeight: number) {
  const leads = leadObjects(slide, ids).filter((object) => !object.locked);
  if (!leads.length) return;
  const alone = leads.length === 1;
  const left = alone ? 0 : Math.min(...leads.map((object) => object.x));
  const top = alone ? 0 : Math.min(...leads.map((object) => object.y));
  const right = alone ? 1_000 : Math.max(...leads.map((object) => object.x + object.width));
  const bottom = alone ? slideHeight : Math.max(...leads.map((object) => object.y + object.height));
  const moveTo = (lead: PresentationObject, x: number, y: number) => {
    const across = x - lead.x, down = y - lead.y;
    if (across || down) for (const object of pickedObjects(slide, [lead.id])) { object.x += across; object.y += down; }
  };
  if (mode === "distribute-x" || mode === "distribute-y") {
    if (leads.length < 3) return;
    const across = mode === "distribute-x";
    const size = (object: PresentationObject) => across ? object.width : object.height;
    const gap = ((across ? right - left : bottom - top) - leads.reduce((total, object) => total + size(object), 0)) / (leads.length - 1);
    let at = across ? left : top;
    for (const object of [...leads].sort((a, b) => across ? a.x - b.x : a.y - b.y)) {
      moveTo(object, across ? at : object.x, across ? object.y : at);
      at += size(object) + gap;
    }
    return;
  }
  for (const object of leads) moveTo(object,
    mode === "left" ? left : mode === "center" ? (left + right - object.width) / 2 : mode === "right" ? right - object.width : object.x,
    mode === "top" ? top : mode === "middle" ? (top + bottom - object.height) / 2 : mode === "bottom" ? bottom - object.height : object.y);
}

/** Holds the chosen objects together, where the front one of them was. */
export function group(slide: PresentationSlide, ids: readonly string[], id: string): PresentationObject | undefined {
  const members = leadObjects(slide, ids);
  if (members.length < 2) return undefined;
  const holder = members.every((object) => holderOf(slide, object) === holderOf(slide, members[0]!)) ? holderOf(slide, members[0]!) : undefined;
  // A group left with one thing in it would be no group.
  if (holder && slide.objects.filter((object) => object.parentId === holder.id).length === members.length) return undefined;
  const x = Math.min(...members.map((object) => object.x)), y = Math.min(...members.map((object) => object.y));
  const made: PresentationObject = {
    id, type: "group", x, y,
    width: Math.max(...members.map((object) => object.x + object.width)) - x,
    height: Math.max(...members.map((object) => object.y + object.height)) - y,
    rotation: 0,
    content: { childIds: members.map((object) => object.id) },
    readingOrder: members.at(-1)!.readingOrder,
    ...(holder ? { parentId: holder.id } : {}),
  };
  for (const object of members) object.parentId = id;
  slide.objects.push(made);
  number(slide, (_holder, siblings) => siblings);
  return made;
}

/** Lets go of what a group holds, each where it was. */
export function ungroup(slide: PresentationSlide, id: string): string[] {
  const gone = slide.objects.find((object) => object.id === id && object.type === "group");
  if (!gone) return [];
  const holder = holderOf(slide, gone);
  const freed = inOrder(slide.objects).filter((object) => object.parentId === id);
  for (const object of freed) {
    if (holder) object.parentId = holder.id;
    else delete object.parentId;
  }
  slide.objects = slide.objects.filter((object) => object !== gone);
  number(slide, (_holder, siblings) => siblings);
  return freed.map((object) => object.id);
}

export type Frame = { x: number; y: number; width: number; height: number };
export type ResizeHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

const boundsOf = (objects: readonly PresentationObject[]): Frame => {
  const x = Math.min(...objects.map((object) => object.x)), y = Math.min(...objects.map((object) => object.y));
  return { x, y, width: Math.max(...objects.map((object) => object.x + object.width)) - x, height: Math.max(...objects.map((object) => object.y + object.height)) - y };
};

/** A group is as large as what it holds, whichever of it was moved, resized or taken out. */
export function fitGroups(slide: PresentationSlide, ids: readonly string[]) {
  const changed = new Set(ids);
  const holders = new Set(slide.objects.filter((object) => changed.has(object.id)).flatMap((object) => holdersOf(slide, object).reverse()));
  for (const holder of holders) {
    const members = slide.objects.filter((object) => object.parentId === holder.id);
    if (!changed.has(holder.id) && !holder.rotation && members.length) Object.assign(holder, boundsOf(members));
  }
}

/** Gives an object a frame, and what a group holds its share of it. `start` is the slide the frame is measured from. */
export function frameTo(slide: PresentationSlide, start: PresentationSlide, id: string, frame: Frame) {
  const held = pickedObjects(start, [id]).map((object) => ({ id: object.id, x: object.x, y: object.y, width: object.width, height: object.height }));
  const from = held.find((object) => object.id === id);
  if (!from) return;
  const wide = from.width ? frame.width / from.width : 1, high = from.height ? frame.height / from.height : 1;
  for (const was of held) {
    const object = slide.objects.find((candidate) => candidate.id === was.id);
    if (object) Object.assign(object, was === from ? frame : { x: frame.x + (was.x - from.x) * wide, y: frame.y + (was.y - from.y) * high, width: was.width * wide, height: was.height * high });
  }
  fitGroups(slide, [id]);
}

/** Turns an object; a group by turning what it holds around its middle. */
export function turn(slide: PresentationSlide, id: string, rotation: number) {
  const object = slide.objects.find((candidate) => candidate.id === id);
  if (!object) return;
  if (object.type !== "group") { object.rotation = rotation; return; }
  const by = rotation - object.rotation, angle = by * Math.PI / 180;
  const middle = { x: object.x + object.width / 2, y: object.y + object.height / 2 };
  const members = pickedObjects(slide, [id]).filter((member) => member.type !== "group");
  for (const member of members) {
    const across = member.x + member.width / 2 - middle.x, down = member.y + member.height / 2 - middle.y;
    member.x = middle.x + across * Math.cos(angle) - down * Math.sin(angle) - member.width / 2;
    member.y = middle.y + across * Math.sin(angle) + down * Math.cos(angle) - member.height / 2;
    member.rotation = (member.rotation + by) % 360;
  }
  fitGroups(slide, members.map((member) => member.id));
}

const SNAP = 8;

/** The nearest line within reach of an edge or the middle of what is dragged. */
function snapped(position: number, size: number, targets: readonly number[]) {
  let best: { by: number; guide: number } | undefined;
  for (const anchor of [position, position + size / 2, position + size])
    for (const guide of targets) {
      const by = guide - anchor;
      if (Math.abs(by) <= SNAP && (!best || Math.abs(by) < Math.abs(best.by))) best = { by, guide };
    }
  return best;
}

const between = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);

/**
 * One step of a drag: what is held goes `by` from where it was at the start,
 * all that is chosen with it. It stays on the slide unless it was already off
 * it, keeps its size, and catches the edges and middles of what stands still.
 * Returns the lines it caught.
 */
export function dragObjects(slide: PresentationSlide, start: PresentationSlide, ids: readonly string[], by: { x: number; y: number }, slideHeight: number, snap = true): { x?: number; y?: number } {
  const leads = leadObjects(start, ids).filter((object) => !object.locked);
  if (!leads.length) return {};
  const moving = pickedObjects(start, leads.map((object) => object.id));
  const from = boundsOf(leads);
  let across = Math.round(by.x), down = Math.round(by.y);
  const guides: { x?: number; y?: number } = {};
  if (snap) {
    const holders = new Set(leads.flatMap((object) => holdersOf(start, object)));
    const still = start.objects.filter((object) => !object.hidden && !moving.includes(object) && !holders.has(object));
    const x = snapped(from.x + across, from.width, [0, 500, 1_000, ...still.flatMap((object) => [object.x, object.x + object.width / 2, object.x + object.width])]);
    const y = snapped(from.y + down, from.height, [0, slideHeight / 2, slideHeight, ...still.flatMap((object) => [object.y, object.y + object.height / 2, object.y + object.height])]);
    if (x) { across += x.by; guides.x = x.guide; }
    if (y) { down += y.by; guides.y = y.guide; }
  }
  const spaceRight = 1_000 - from.width, spaceBelow = slideHeight - from.height;
  across = between(from.x + across, Math.min(0, from.x, spaceRight), Math.max(0, from.x, spaceRight)) - from.x;
  down = between(from.y + down, Math.min(0, from.y, spaceBelow), Math.max(0, from.y, spaceBelow)) - from.y;
  for (const was of moving) {
    const object = slide.objects.find((candidate) => candidate.id === was.id);
    if (object) Object.assign(object, { x: was.x + across, y: was.y + down });
  }
  fitGroups(slide, moving.map((object) => object.id));
  return guides;
}

/** The frame a handle dragged `by` from the start makes, with the opposite side held still. */
export function resizedFrame(from: Frame, handle: ResizeHandle, by: { x: number; y: number }, slideHeight: number, keepShape: boolean): Frame {
  const west = handle.includes("w"), north = handle.includes("n"), sideways = west || handle.includes("e"), upright = north || handle.includes("s");
  const right = from.x + from.width, bottom = from.y + from.height;
  const most = { width: west ? right - Math.min(0, from.x) : Math.max(1_000, right) - from.x, height: north ? bottom - Math.min(0, from.y) : Math.max(slideHeight, bottom) - from.y };
  let width = sideways ? between(from.width + Math.round(west ? -by.x : by.x), Math.min(from.width, 10), most.width) : from.width;
  let height = upright ? between(from.height + Math.round(north ? -by.y : by.y), Math.min(from.height, 10), most.height) : from.height;
  if (keepShape && sideways && upright && from.width && from.height) {
    const wide = width / from.width, high = height / from.height;
    const scale = Math.min(Math.abs(wide - 1) > Math.abs(high - 1) ? wide : high, most.width / from.width, most.height / from.height);
    width = from.width * scale;
    height = from.height * scale;
  }
  return { x: west ? right - width : from.x, y: north ? bottom - height : from.y, width, height };
}
