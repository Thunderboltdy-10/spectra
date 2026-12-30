import type { EditorView } from "@tiptap/pm/view";

/** The place between two blocks of the page nearest a point on the screen: where something dropped there goes. */
export function blockGapAt(view: EditorView, point: { x: number; y: number }) {
  const end = view.state.doc.content.size;
  let at = end;
  view.state.doc.forEach((node, offset) => {
    if (at !== end) return;
    const element = view.nodeDOM(offset);
    if (!(element instanceof Element)) return;
    const box = element.getBoundingClientRect();
    if (point.y < box.top + box.height / 2) at = offset;
    else if (point.y < box.bottom) at = offset + node.nodeSize;
  });
  return at;
}
