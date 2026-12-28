/*
 * The opening of a long document.
 *
 * A shared document is shown from its saved copy until its live room arrives,
 * and the room's copy is then built in a new editor. Building all of a long
 * document twice held the whole app still, so while the room is on its way
 * only the first screens are drawn: the page appears at once, and the rest
 * comes with the room.
 */

/** Blocks drawn while the room arrives: more than the tallest screen holds. */
export const FIRST_SCREEN_BLOCKS = 60;
/** Shorter than this, a document is drawn whole from the start. */
const LONG_DOCUMENT_BLOCKS = 160;
/** A room this late is waited for with the whole document on the page. */
export const FIRST_SCREEN_MS = 900;

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const field = (value: unknown, key: string) =>
  value && typeof value === "object" ? (value as Record<string, unknown>)[key] : undefined;

/** The document's content cut to its first screens, or null when it is short enough to draw whole. */
export function firstScreenContent(content: unknown): Record<string, unknown> | null {
  if (!content || typeof content !== "object") return null;
  const blocks = list(field(content, "blocks"));
  const tiptap = field(content, "tiptap");
  const nodes = list(field(tiptap, "content"));
  if (Math.max(blocks.length, nodes.length) < LONG_DOCUMENT_BLOCKS) return null;
  if (!nodes.length) return { ...(content as object), blocks: blocks.slice(0, FIRST_SCREEN_BLOCKS) };
  const shown = nodes.slice(0, FIRST_SCREEN_BLOCKS);
  // The blocks these nodes are drawn from, and none after them: a block with no
  // node reads as a mirror that is out of date.
  const ids = new Set(shown.map((node) => field(field(node, "attrs"), "blockId")).filter(Boolean));
  let last = -1;
  blocks.forEach((block, index) => {
    if (ids.has(field(block, "id"))) last = index;
  });
  return { ...(content as object), tiptap: { ...(tiptap as object), content: shown }, blocks: blocks.slice(0, last + 1) };
}
