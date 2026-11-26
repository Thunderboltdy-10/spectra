import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { TextSelection, type Transaction } from "@tiptap/pm/state";

/*
 * Every bullet, number and checkbox is a line of its own: it is picked up,
 * moved and dropped by itself, with whatever is nested under it. Dropped in
 * another list it becomes one of that list's items; dropped between blocks it
 * starts a list there. It keeps its block id, so comments and changes
 * anchored to it follow.
 */

export const isListItem = (node: ProseMirrorNode | null | undefined) =>
  node?.type.name === "listItem" || node?.type.name === "taskItem";

export const isList = (node: ProseMirrorNode | null | undefined) =>
  node?.type.name === "bulletList" || node?.type.name === "orderedList" || node?.type.name === "taskList";

/** The innermost list item a position is in, as its own position. */
export function listItemAt(doc: ProseMirrorNode, pos: number): number | null {
  const $pos = doc.resolve(pos);
  for (let depth = $pos.depth; depth > 0; depth -= 1) if (isListItem($pos.node(depth))) return $pos.before(depth);
  return null;
}

/** Where a line lands: beside another item, or beside a block outside any list. */
export type LineTarget = { pos: number; side: "before" | "after" };

/** The item as an item of this list: a bullet let go among checkboxes is a checkbox. */
function asItemOf(item: ProseMirrorNode, list: ProseMirrorNode): ProseMirrorNode | null {
  const wanted = item.type.schema.nodes[list.type.name === "taskList" ? "taskItem" : "listItem"];
  if (!wanted) return null;
  if (item.type === wanted) return item;
  return wanted.validContent(item.content) ? wanted.create({ blockId: item.attrs.blockId ?? null }, item.content) : null;
}

/** Moves the list item at `from` to `target`; false when that changes nothing or cannot be. */
export function moveListItem(tr: Transaction, from: number, target: LineTarget): boolean {
  const doc = tr.doc;
  const item = doc.nodeAt(from);
  const beside = doc.nodeAt(target.pos);
  if (!item || !beside || !isListItem(item)) return false;
  const end = from + item.nodeSize;
  // Not into itself, nor into what is nested under it.
  if (target.pos >= from && target.pos < end) return false;

  let at = target.side === "before" ? target.pos : target.pos + beside.nodeSize;
  let list: ProseMirrorNode | null = null;
  if (isListItem(beside)) {
    list = doc.resolve(target.pos).parent;
    const nested = beside.lastChild;
    // Right under an item that has items of its own is their first place.
    if (target.side === "after" && isList(nested)) {
      at = target.pos + beside.nodeSize - 1 - nested!.nodeSize + 1;
      list = nested!;
    }
  } else {
    const $at = doc.resolve(at);
    const own = doc.resolve(from).parent;
    if ($at.nodeBefore?.type === own.type && target.side === "before") {
      at -= 1;
      list = $at.nodeBefore;
    } else if ($at.nodeAfter?.type === own.type && target.side === "after") {
      at += 1;
      list = $at.nodeAfter;
    }
  }
  let moved: ProseMirrorNode | null;
  if (list) moved = asItemOf(item, list);
  else {
    const own = doc.resolve(from).parent;
    moved = own.type.create({ ...own.attrs, blockId: null, ...("start" in own.attrs ? { start: 1 } : {}) }, item);
  }
  if (!moved || at === from || at === end) return false;

  // A list left with nothing in it goes too.
  let cutFrom = from;
  let cutTo = end;
  const $from = doc.resolve(from);
  if ($from.parent.childCount === 1) {
    cutFrom = $from.before();
    cutTo = $from.after();
  }
  if (at >= cutFrom && at <= cutTo) return false;

  tr.insert(at, moved);
  const shift = at <= cutFrom ? moved.nodeSize : 0;
  tr.delete(cutFrom + shift, cutTo + shift);
  const landed = at < cutFrom ? at : at - (cutTo - cutFrom);
  // Into the item's own text: past the list that was made for it.
  tr.setSelection(TextSelection.near(tr.doc.resolve(landed + 1)));
  return true;
}

/** One line up or down: past the next item, and out of the list at its ends. */
export function stepListItem(tr: Transaction, from: number, direction: -1 | 1): boolean {
  const $from = tr.doc.resolve(from);
  const index = $from.index();
  const list = $from.parent;
  const neighbour = index + direction;
  if (neighbour >= 0 && neighbour < list.childCount) {
    const item = list.child(index);
    const other = list.child(neighbour);
    const start = direction < 0 ? from - other.nodeSize : from;
    tr.replaceWith(start, start + item.nodeSize + other.nodeSize, direction < 0 ? [item, other] : [other, item]);
    tr.setSelection(TextSelection.near(tr.doc.resolve(direction < 0 ? start + 1 : start + other.nodeSize + 1)));
    return true;
  }
  const side = direction < 0 ? "before" : "after";
  const holder = $from.depth > 1 ? $from.node(-1) : null;
  // Nested: it steps out beside the item it was under.
  if (holder && isListItem(holder)) {
    if (direction < 0) return moveListItem(tr, from, { pos: $from.before($from.depth - 1), side });
    const parent = $from.before($from.depth - 1);
    const at = parent + holder.nodeSize;
    const moved = asItemOf(list.child(index), $from.node(-2));
    if (!moved) return false;
    tr.insert(at, moved);
    if (list.childCount === 1) tr.delete($from.before(), $from.after());
    else tr.delete(from, from + list.child(index).nodeSize);
    const cut = list.childCount === 1 ? list.nodeSize : list.child(index).nodeSize;
    tr.setSelection(TextSelection.near(tr.doc.resolve(at - cut + 1)));
    return true;
  }
  const $list = tr.doc.resolve($from.before());
  const next = $list.parent.maybeChild($list.index() + direction);
  if (!next) return false;
  const pos = direction < 0 ? $from.before() - next.nodeSize : $from.after();
  // A list of its own kind next door takes it in at its near end.
  if (isList(next) && next.childCount) {
    const near = direction < 0 ? pos + next.nodeSize - 1 - next.lastChild!.nodeSize : pos + 1;
    if (asItemOf(list.child(index), next)) {
      if (direction < 0 && isList(next.lastChild!.lastChild)) return moveListItem(tr, from, { pos, side });
      return moveListItem(tr, from, { pos: near, side: direction < 0 ? "after" : "before" });
    }
  }
  return moveListItem(tr, from, { pos, side });
}
