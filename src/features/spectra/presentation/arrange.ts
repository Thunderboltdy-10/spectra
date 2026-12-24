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

/** What was chosen, without the members of a group that was chosen itself. */
export function leadObjects(slide: PresentationSlide, ids: readonly string[]) {
  const chosen = new Set(ids);
  return inOrder(slide.objects).filter((object) => {
    if (!chosen.has(object.id)) return false;
    const seen = new Set<string>();
    for (let holder = holderOf(slide, object); holder && !seen.has(holder.id); holder = holderOf(slide, holder)) {
      if (chosen.has(holder.id)) return false;
      seen.add(holder.id);
    }
    return true;
  });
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
