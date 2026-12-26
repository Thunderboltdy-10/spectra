import { Extension, type Editor } from "@tiptap/core";
import { BubbleMenuPlugin } from "@tiptap/extension-bubble-menu";
import { NodeSelection, Plugin, PluginKey, TextSelection, type EditorState } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { CONTEXT_MENU_ESCAPED, formatBarClicks } from "./format-bar-clicks";

/*
 * The floating formatting bar, as Word's mini toolbar: it opens on a
 * right-click, sitting just above the menu and lined up with its left edge,
 * and when words are selected with the pointer, just above where the pointer
 * let go, so it is a short move away and never over the words chosen. A
 * right-click outside the selection moves the caret there first (or picks the
 * picture or table it landed on), as a right-click does in Word; Shift and
 * right-click still give the browser's own menu. The bar closes when the
 * selection moves, the words change, or on Escape.
 */

const formatMenuKey = new PluginKey<boolean>("formatMenu");
/** The floating bar's own plugin key (BubbleMenu's `pluginKey`), told to show and hide. */
export const FORMAT_BAR_KEY = "formatBar";

type Anchor = { x: number; y: number; menu: boolean };
const anchors = new WeakMap<EditorView, Anchor>();

/**
 * What the bar is placed against (BubbleMenu's `getReferencedVirtualElement`):
 * the right-click menu once it is on the page, else the point the pointer
 * pressed or let go at.
 */
export function formatBarReference(view: EditorView) {
  const anchor = anchors.get(view);
  if (!anchor) return null;
  const menu = anchor.menu ? document.querySelector<HTMLElement>("[data-studio-context-menu]") : null;
  // The popper's wrapper holds where the menu stands; the menu itself scales in as it opens.
  const box = (menu?.closest<HTMLElement>("[data-radix-popper-content-wrapper]") ?? menu)?.getBoundingClientRect();
  // Until the menu has been placed it sits off screen or has no size.
  const rect = box && box.width > 0 && box.bottom > 0 ? box : new DOMRect(anchor.x, anchor.y, 0, 0);
  return { getBoundingClientRect: () => rect, getClientRects: () => [rect] };
}

/** Show the bar against `anchor`, and place it again once it and the menu have measured themselves. */
function showBar(view: EditorView, anchor: Anchor, transaction = view.state.tr) {
  anchors.set(view, anchor);
  view.dispatch(transaction.setMeta(formatMenuKey, true).setMeta(FORMAT_BAR_KEY, "show"));
  const place = () => {
    if (!view.isDestroyed && formatMenuOpen(view.state)) view.dispatch(view.state.tr.setMeta(FORMAT_BAR_KEY, "updatePosition"));
  };
  requestAnimationFrame(place);
  if (anchor.menu) {
    // The menu is placed a frame or two after it mounts; twice is enough.
    setTimeout(place, 60);
    setTimeout(place, 180);
  }
}

/** Whether a right-click asked for the floating bar and it still stands. */
export function formatMenuOpen(state: EditorState) {
  return formatMenuKey.getState(state) ?? false;
}

export const FormatMenu = Extension.create({
  name: "formatMenu",
  addProseMirrorPlugins() {
    return [
      new Plugin<boolean>({
        key: formatMenuKey,
        state: {
          init: () => false,
          apply(transaction, open) {
            const asked = transaction.getMeta(formatMenuKey) as boolean | undefined;
            if (asked !== undefined) return asked;
            return open && !transaction.selectionSet && !transaction.docChanged;
          },
        },
        view(view) {
          // Escape on the right-click menu puts its bar away too.
          const dismissed = () => {
            if (!view.isDestroyed && formatMenuOpen(view.state) && anchors.get(view)?.menu)
              view.dispatch(view.state.tr.setMeta(formatMenuKey, false).setMeta(FORMAT_BAR_KEY, "hide"));
          };
          window.addEventListener(CONTEXT_MENU_ESCAPED, dismissed);
          return { destroy: () => window.removeEventListener(CONTEXT_MENU_ESCAPED, dismissed) };
        },
        props: {
          handleDOMEvents: {
            mousedown(view, event) {
              if (event.button !== 0 || !view.editable) return false;
              // A press anywhere in the text puts the bar away, even one that leaves the caret where it was.
              if (formatMenuOpen(view.state)) view.dispatch(view.state.tr.setMeta(formatMenuKey, false).setMeta(FORMAT_BAR_KEY, "hide"));
              const letGo = (up: MouseEvent) => {
                window.removeEventListener("mouseup", letGo, true);
                // After ProseMirror has settled the selection the press made.
                setTimeout(() => {
                  if (view.isDestroyed || !view.editable || !view.hasFocus()) return;
                  const { selection } = view.state;
                  if (!(selection instanceof TextSelection) || selection.empty) return;
                  if (!view.state.doc.textBetween(selection.from, selection.to, " ").trim()) return;
                  showBar(view, { x: up.clientX, y: up.clientY, menu: false });
                }, 0);
              };
              window.addEventListener("mouseup", letGo, true);
              return false;
            },
            contextmenu(view, event) {
              if (event.shiftKey || !view.editable) return false;
              event.preventDefault();
              formatBarClicks.add(event);
              const transaction = view.state.tr;
              const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
              const { from, to } = view.state.selection;
              if (at && (at.pos < from || at.pos > to)) {
                const node = at.inside >= 0 ? view.state.doc.nodeAt(at.inside) : null;
                transaction.setSelection(
                  node?.isAtom
                    ? NodeSelection.create(view.state.doc, at.inside)
                    : TextSelection.near(view.state.doc.resolve(at.pos)),
                );
              }
              view.focus();
              showBar(view, { x: event.clientX, y: event.clientY, menu: true }, transaction);
              return true;
            },
          },
          handleKeyDown(view, event) {
            if (event.key !== "Escape" || !formatMenuOpen(view.state)) return false;
            // This Escape only closes the bar; whatever holds the editor must not act on it too.
            event.stopPropagation();
            view.dispatch(view.state.tr.setMeta(formatMenuKey, false).setMeta(FORMAT_BAR_KEY, "hide"));
            return true;
          },
        },
      }),
    ];
  },
});

/**
 * The floating bar itself, part of the editor from the start. Adding it to an
 * editor that is already up (as TipTap's React component does) starts every
 * other plugin again, which lays a long document out a second time.
 */
export const FormatBar = Extension.create<{ element: () => HTMLElement | null; shows: (props: { editor: Editor; state: EditorState }) => boolean }>({
  name: "formatBar",
  addOptions() {
    return { element: () => null, shows: () => false };
  },
  addProseMirrorPlugins() {
    const element = this.options.element();
    if (!element) return [];
    const { editor } = this;
    return [
      BubbleMenuPlugin({
        pluginKey: FORMAT_BAR_KEY,
        editor,
        element,
        appendTo: () => document.body,
        getReferencedVirtualElement: () => formatBarReference(editor.view),
        options: { placement: "top-start", offset: 6, flip: true, shift: { padding: 8 } },
        shouldShow: ({ editor: current, state }) => this.options.shows({ editor: current as Editor, state }),
      }),
    ];
  },
});
