/*
 * What a Ctrl or Shift press changes in what is picked, in the order the page
 * shows things. Picking only ever adds, except for the thing pressed again
 * and for a range drawn shorter: what was gathered elsewhere stays.
 */

export type PickCursor = { anchorId: string | null; cursorId: string | null };

export function pickChange(
  order: readonly string[],
  cursor: PickCursor,
  id: string,
  intent: "toggle" | "range",
  has: (id: string) => boolean,
): { add: string[]; remove: string[]; cursor: PickCursor } {
  const from = intent === "range" && cursor.anchorId ? order.indexOf(cursor.anchorId) : -1;
  const to = order.indexOf(id);
  if (from < 0 || to < 0) {
    const on = intent === "toggle" && has(id);
    return { add: on ? [] : [id], remove: on ? [id] : [], cursor: { anchorId: id, cursorId: id } };
  }
  const between = (a: number, b: number) => order.slice(Math.min(a, b), Math.max(a, b) + 1);
  const add = between(from, to);
  // The end of the range last drawn from the same place moves; the rest of the choice does not.
  const before = cursor.cursorId ? order.indexOf(cursor.cursorId) : -1;
  const kept = new Set(add);
  const remove = before < 0 ? [] : between(from, before).filter((other) => !kept.has(other));
  return { add, remove, cursor: { anchorId: cursor.anchorId, cursorId: id } };
}
