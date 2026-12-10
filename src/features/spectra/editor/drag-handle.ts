import { followDragEdges } from "./drag-edge-scroll";
import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { NodeSelection, Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { isList, isListItem, moveListItem, type LineTarget } from "./list-lines";

/** A line that can be picked up: a block, or one item of a list. */
type Line = { pos: number; size: number; element: HTMLElement; item: boolean };

// The handles stand in the margin, clear of the words they move.
const GUTTER_GAP = 12;
const CONTROL_WIDTH = 46;

function lineAt(view: EditorView, pos: number, node: ProseMirrorNode): Line | null {
  const element = view.nodeDOM(pos) as HTMLElement | null;
  return element?.getBoundingClientRect ? { pos, size: node.nodeSize, element, item: isListItem(node) } : null;
}

/** How far a height is from an element: 0 inside it. */
function away(element: HTMLElement, y: number) {
  const rect = element.getBoundingClientRect();
  return y < rect.top ? rect.top - y : y > rect.bottom ? y - rect.bottom : 0;
}

/** The item of a list (or of what is nested in it) level with `y`, or nearest to it. */
function itemIn(view: EditorView, list: ProseMirrorNode, listPos: number, y: number): Line | null {
  let best: { line: Line; node: ProseMirrorNode; far: number } | null = null;
  list.forEach((node, offset) => {
    const line = lineAt(view, listPos + 1 + offset, node);
    if (!line) return;
    const far = away(line.element, y);
    if (!best || far < best.far) best = { line, node, far };
  });
  const found = best as { line: Line; node: ProseMirrorNode; far: number } | null;
  if (!found) return null;
  // Level with what is nested under it, the nested line is the one meant.
  let inner: Line | null = null;
  found.node.forEach((child, offset) => {
    if (inner || !isList(child)) return;
    const pos = found.line.pos + 1 + offset;
    const element = view.nodeDOM(pos) as HTMLElement | null;
    if (element?.getBoundingClientRect && y >= element.getBoundingClientRect().top) inner = itemIn(view, child, pos, y);
  });
  return inner ?? found.line;
}

/** The line level with `y`; with `nearest`, the closest one when none is. */
function lineAtHeight(view: EditorView, y: number, nearest = false): Line | null {
  let best: { line: Line; node: ProseMirrorNode; far: number } | null = null;
  const { doc } = view.state;
  for (let index = 0, pos = 0; index < doc.childCount; index += 1) {
    const node = doc.child(index);
    const line = lineAt(view, pos, node);
    if (line) {
      const far = away(line.element, y);
      if (!best || far < best.far) best = { line, node, far };
      if (far === 0) break;
      // Lines follow one another: past the nearest, they only get further.
      if (best.far < far && line.element.getBoundingClientRect().top > y) break;
    }
    pos += node.nodeSize;
  }
  if (!best || (best.far > 0 && !nearest)) return null;
  return isList(best.node) ? itemIn(view, best.node, best.line.pos, y) ?? best.line : best.line;
}

/** A line's own words, without what is nested under it. */
const ownRect = (line: Line) => {
  const own = line.item ? line.element.querySelector("p, :scope > div > p") : null;
  return (own ?? line.element).getBoundingClientRect();
};

function firstLineTop(element: HTMLElement, fallbackTop: number) {
  const range = document.createRange();
  range.selectNodeContents(element);
  const rects = [...range.getClientRects()].filter((rect) => rect.height > 0 && rect.width > 0);
  if (rects.length === 0) return fallbackTop;
  return Math.min(...rects.map((rect) => rect.top));
}

function controls() {
  const root = document.createElement("div");
  root.className = "editor-gutter-controls";
  root.contentEditable = "false";
  const add = document.createElement("button");
  add.type = "button";
  add.className = "editor-gutter-button";
  add.setAttribute("aria-label", "Add block below");
  add.textContent = "+";
  const grip = document.createElement("button");
  grip.type = "button";
  grip.className = "editor-gutter-button editor-gutter-grip";
  grip.setAttribute("aria-label", "Drag block");
  grip.setAttribute("draggable", "true");
  grip.textContent = "⠿";
  root.append(add, grip);
  // Where a list line would land while it is dragged.
  const mark = document.createElement("div");
  mark.className = "editor-line-drop";
  mark.setAttribute("aria-hidden", "true");
  mark.hidden = true;
  return { root, add, grip, mark };
}

export const DragHandle = Extension.create({
  name: "spectraDragHandle",
  addProseMirrorPlugins() {
    const ui = controls();
    let active: Line | null = null;
    /** The list line being dragged, and where it would land. */
    let dragged: number | null = null;
    let target: LineTarget | null = null;
    const wrapperOf = (view: EditorView) =>
      (view.dom.closest(".tiptap-root") as HTMLElement | null) ?? view.dom.parentElement;
    const hide = () => {
      ui.root.dataset.visible = "false";
      ui.root.style.opacity = "0";
      active = null;
    };
    const place = (view: EditorView, line: Line) => {
      const wrapper = wrapperOf(view);
      if (!wrapper) return;
      const outer = wrapper.getBoundingClientRect();
      const rect = line.element.getBoundingClientRect();
      const lineTop = firstLineTop(line.element, rect.top);
      const controlHeight = ui.root.offsetHeight || 22;
      const top = lineTop - outer.top - (controlHeight - 22) / 2;
      // A list's lines keep their handles in the margin too, clear of their markers.
      const block = line.item ? (view.nodeDOM(view.state.doc.resolve(line.pos).before(1)) as HTMLElement | null) : null;
      const edge = (block?.getBoundingClientRect?.() ?? rect).left;
      const left = edge - outer.left - CONTROL_WIDTH - GUTTER_GAP;
      ui.root.style.top = `${Math.max(0, top)}px`;
      ui.root.style.left = `${Math.max(0, left)}px`;
      ui.root.style.opacity = "1";
      ui.root.dataset.visible = "true";
      ui.add.setAttribute("aria-label", line.item ? "Add item below" : "Add block below");
      ui.grip.setAttribute("aria-label", line.item ? "Drag item" : "Drag block");
    };
    return [
      new Plugin({
        key: new PluginKey("spectraDragHandle"),
        view: (view) => {
          const wrapper = wrapperOf(view);
          wrapper?.append(ui.root, ui.mark);
          hide();
          const add = () => {
            if (!active) return;
            const { state } = view;
            const position = active.pos + active.size;
            if (active.item) {
              const item = state.doc.nodeAt(active.pos)?.type.createAndFill();
              if (!item) return;
              const transaction = state.tr.insert(position, item);
              transaction.setSelection(TextSelection.near(transaction.doc.resolve(position + 1)));
              view.dispatch(transaction.scrollIntoView());
              view.focus();
              return;
            }
            const paragraph = state.schema.nodes.paragraph?.create();
            if (!paragraph) return;
            const transaction = state.tr.insert(position, paragraph);
            transaction.setSelection(
              TextSelection.create(transaction.doc, position + 1),
            );
            view.dispatch(transaction.scrollIntoView());
            view.focus();
            // Insert the slash as typed text so the suggestion plugin opens.
            view.dispatch(view.state.tr.insertText("/"));
          };
          const drag = (event: DragEvent) => {
            if (!active) return;
            event.dataTransfer?.setDragImage(active.element, 12, 12);
            if (active.item) {
              dragged = active.pos;
              event.dataTransfer?.setData("text/plain", active.element.textContent ?? "");
              if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
              return;
            }
            const selection = NodeSelection.create(view.state.doc, active.pos);
            view.dispatch(view.state.tr.setSelection(selection));
            // The grip sits outside the editor, so ProseMirror never saw this
            // drag start: tell it what is moving, as its own dragstart would,
            // so the drop moves the block (or lays a reference on another).
            view.dragging = { slice: selection.content(), move: true, node: selection } as typeof view.dragging;
            event.dataTransfer?.setData("text/plain", "spectra-block");
          };
          const dragEnd = () => {
            view.dragging = null;
            dragged = null;
            target = null;
            ui.mark.hidden = true;
          };
          // A list line is let go between lines, so it is followed here rather
          // than by the caret position ProseMirror would drop a block at.
          const dragOver = (event: DragEvent) => {
            if (dragged === null || !wrapper) return;
            event.preventDefault();
            event.stopPropagation();
            if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
            const line = lineAtHeight(view, event.clientY, true);
            const item = view.state.doc.nodeAt(dragged);
            target = null;
            ui.mark.hidden = true;
            if (!line || !item || (line.pos >= dragged && line.pos < dragged + item.nodeSize)) return;
            const rect = ownRect(line);
            const side = event.clientY < rect.top + rect.height / 2 ? "before" : "after";
            target = { pos: line.pos, side };
            // Nothing to show where it would stay as it is.
            if (!moveListItem(view.state.tr, dragged, target)) return;
            const outer = wrapper.getBoundingClientRect();
            ui.mark.hidden = false;
            ui.mark.style.top = `${(side === "before" ? rect.top : rect.bottom) - outer.top}px`;
            ui.mark.style.left = `${rect.left - outer.left}px`;
            ui.mark.style.width = `${rect.width}px`;
          };
          const drop = (event: DragEvent) => {
            if (dragged === null) return;
            event.preventDefault();
            event.stopPropagation();
            const transaction = view.state.tr;
            if (target && moveListItem(transaction, dragged, target)) {
              view.dispatch(transaction.setMeta("uiEvent", "drop").scrollIntoView());
              view.focus();
            }
            hide();
            dragEnd();
          };
          ui.add.addEventListener("click", add);
          ui.grip.addEventListener("dragstart", drag);
          ui.grip.addEventListener("dragend", dragEnd);
          wrapper?.addEventListener("dragover", dragOver, true);
          wrapper?.addEventListener("drop", drop, true);
          const onScroll = () => {
            if (active) place(view, active);
          };
          view.dom.addEventListener("scroll", onScroll, { passive: true });
          const scrollParent = view.dom.closest(
            ".spectra-document-editor, .tiptap-root, [data-document-scroll]",
          );
          scrollParent?.addEventListener("scroll", onScroll, { passive: true });
          const stopEdges = followDragEdges(view.dom);
          return {
            update: (current, previous) => {
              // A line that moved or went is no longer the one the handles are beside.
              if (current.state.doc.eq(previous.doc)) return;
              dragged = null;
              if (active) hide();
            },
            destroy: () => {
              ui.add.removeEventListener("click", add);
              ui.grip.removeEventListener("dragstart", drag);
              ui.grip.removeEventListener("dragend", dragEnd);
              wrapper?.removeEventListener("dragover", dragOver, true);
              wrapper?.removeEventListener("drop", drop, true);
              view.dom.removeEventListener("scroll", onScroll);
              scrollParent?.removeEventListener("scroll", onScroll);
              stopEdges();
              ui.root.remove();
              ui.mark.remove();
            },
          };
        },
        props: {
          handleDOMEvents: {
            mousemove(view, event) {
              const line = lineAtHeight(view, event.clientY);
              if (!line) {
                if (!ui.root.matches(":hover")) hide();
                return false;
              }
              active = line;
              place(view, line);
              return false;
            },
            mouseleave() {
              if (!ui.root.matches(":hover")) hide();
              return false;
            },
            scroll(view) {
              if (active) place(view, active);
              return false;
            },
          },
        },
      }),
    ];
  },
});
