import { Extension, type Editor } from "@tiptap/core";
import type { Mark, Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection, type EditorState } from "@tiptap/pm/state";

/*
 * Word's format painter. Press it with the caret in text that looks right and
 * the pointer becomes a brush: the next words dragged over (or the word or
 * paragraph clicked) take that look. Pressed twice, the brush stays until
 * Escape. Links, comments and tracked changes are never part of a look.
 */

/** The marks that are how text looks, rather than what it is. */
const LOOK_MARKS: ReadonlySet<string> = new Set([
  "bold", "italic", "underline", "strike", "textStyle", "highlight", "subscript", "superscript", "smallCaps", "allCaps",
]);

/** The paragraph's own format, in the names paragraphs and headings share. */
const LOOK_ATTRIBUTES = [
  "textAlign", "lineSpacing", "spacingAfter", "spacingBefore", "firstLineIndent", "indentLevel", "frameBorder", "frameShading", "styleId", "blockStyle",
] as const;

type ListKind = "bulletList" | "orderedList" | null;

type BlockLook = { type: "paragraph" | "heading"; attrs: Record<string, unknown>; list: ListKind };

export type HeldFormat = {
  marks: readonly Mark[];
  /** Left out when only some words of a paragraph were picked up. */
  block?: BlockLook;
  sticky: boolean;
};

export const formatPainterKey = new PluginKey<HeldFormat | null>("spectraFormatPainter");

export function heldFormat(state: EditorState): HeldFormat | null {
  return formatPainterKey.getState(state) ?? null;
}

const isLookBlock = (node: ProseMirrorNode) => node.type.name === "paragraph" || node.type.name === "heading";

function listAround(state: EditorState, pos: number): ListKind {
  const at = state.doc.resolve(pos);
  for (let depth = at.depth; depth > 0; depth -= 1) {
    const name = at.node(depth).type.name;
    if (name === "bulletList" || name === "orderedList") return name;
  }
  return null;
}

/** The look at the selection's start: its character marks, and its paragraph when the whole of one was chosen. */
export function pickUpFormat(state: EditorState, sticky = false): HeldFormat | null {
  const { $from, from, to, empty } = state.selection;
  const block = $from.parent;
  if (!block.isTextblock) return null;
  let marks: readonly Mark[] = state.storedMarks ?? $from.marks();
  if (!empty) {
    let first: ProseMirrorNode | null = null;
    state.doc.nodesBetween(from, to, (node) => {
      if (first) return false;
      if (node.isText) first = node;
      return true;
    });
    if (first) marks = (first as ProseMirrorNode).marks;
  } else if ($from.parentOffset === 0 && block.firstChild?.isText) {
    marks = block.firstChild.marks;
  }
  const wholeBlock = empty || to >= $from.end() && from <= $from.start();
  return {
    marks: marks.filter((mark) => LOOK_MARKS.has(mark.type.name)),
    ...(wholeBlock && isLookBlock(block)
      ? {
          block: {
            type: block.type.name as "paragraph" | "heading",
            attrs: Object.fromEntries(
              [...LOOK_ATTRIBUTES, "level"].filter((key) => key in block.attrs).map((key) => [key, block.attrs[key]]),
            ),
            list: listAround(state, from),
          },
        }
      : {}),
    sticky,
  };
}

/** The word the caret stands in, or nothing when it stands between words. */
function wordAt(state: EditorState, pos: number): { from: number; to: number } | null {
  const at = state.doc.resolve(pos);
  if (!at.parent.isTextblock) return null;
  // A leaf (an equation, a picture) is one character here too, so offsets stay true.
  const text = at.parent.textBetween(0, at.parent.content.size, undefined, "￼");
  const letter = (character: string | undefined) => Boolean(character && /[\p{L}\p{N}_'’-]/u.test(character));
  let start = at.parentOffset;
  let end = at.parentOffset;
  while (letter(text[start - 1])) start -= 1;
  while (letter(text[end])) end += 1;
  return start === end ? null : { from: at.start() + start, to: at.start() + end };
}

/** Gives the held look to what is selected, as one change. False when there is nothing it can apply to. */
export function applyHeldFormat(editor: Editor, held: HeldFormat, { lists = true }: { lists?: boolean } = {}): boolean {
  const { state } = editor;
  const { selection, schema } = state;
  const { from, to, empty, $from, $to } = selection;
  const click = empty;
  const spansBlocks = !$from.sameParent($to);
  const wholeBlock = !click && from <= $from.start() && to >= $to.end();
  const paintBlocks = Boolean(held.block) && (click || spansBlocks || wholeBlock);
  let range: { from: number; to: number } | null = { from, to };
  if (click) range = paintBlocks ? { from: $from.start(), to: $from.end() } : wordAt(state, from);
  if (!range && !paintBlocks) return false;

  const tr = state.tr;
  if (paintBlocks && held.block) {
    const look = held.block;
    const target = schema.nodes[look.type];
    state.doc.nodesBetween(from, to, (node, pos) => {
      if (!node.isTextblock) return true;
      if (!isLookBlock(node) || !target) return false;
      const attrs: Record<string, unknown> = { ...node.attrs };
      for (const key of LOOK_ATTRIBUTES) {
        if (key in (target.spec.attrs ?? {})) attrs[key] = look.attrs[key] ?? null;
      }
      if (look.type === "heading") attrs.level = look.attrs.level ?? 1;
      if (look.type !== node.type.name) delete attrs.headingNumber;
      const parent = state.doc.resolve(pos);
      if (look.type === node.type.name || parent.parent.canReplaceWith(parent.index(), parent.index() + 1, target)) {
        tr.setNodeMarkup(pos, target, attrs);
      }
      return false;
    });
  }
  if (range && range.to > range.from) {
    const { from: start, to: end } = range;
    for (const name of LOOK_MARKS) {
      const type = schema.marks[name];
      if (type) tr.removeMark(start, end, type);
    }
    for (const mark of held.marks) tr.addMark(start, end, mark);
  }
  if (!tr.docChanged) return false;
  tr.setSelection(TextSelection.create(tr.doc, Math.min(to, tr.doc.content.size)));
  editor.view.dispatch(tr);

  // A list is the paragraph's too: give it the same kind, or take it out of one.
  if (lists && paintBlocks && held.block) {
    const now = listAround(editor.state, editor.state.selection.from);
    if (held.block.list !== now) {
      const chain = editor.chain();
      if (held.block.list === "bulletList") chain.toggleBulletList().run();
      else if (held.block.list === "orderedList") chain.toggleOrderedList().run();
      else if (now) chain.liftListItem("listItem").run();
    }
  }
  return true;
}

export type FormatPainterOptions = {
  /**
   * Whether a change may be made here at all, and whether a list may change. A
   * function, read each time: Tiptap deep-copies plain objects in configure(),
   * so a ref handed in would never see later changes.
   */
  allowed: () => { edit: boolean; lists: boolean };
};

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    spectraFormatPainter: {
      /** Picks up the look at the caret; held already, puts the brush down. */
      holdFormat: (sticky?: boolean) => ReturnType;
      dropFormat: () => ReturnType;
    };
  }
}

export const FormatPainter = Extension.create<FormatPainterOptions>({
  name: "spectraFormatPainter",
  priority: 120,

  addOptions() {
    return { allowed: () => ({ edit: true, lists: true }) };
  },

  addCommands() {
    return {
      holdFormat:
        (sticky = false) =>
        ({ state, tr, dispatch }) => {
          const held = pickUpFormat(state, sticky);
          if (!held) return false;
          dispatch?.(tr.setMeta(formatPainterKey, held));
          return true;
        },
      dropFormat:
        () =>
        ({ state, tr, dispatch }) => {
          if (!heldFormat(state)) return false;
          dispatch?.(tr.setMeta(formatPainterKey, null));
          return true;
        },
    };
  },

  addKeyboardShortcuts() {
    return {
      // Word's own: copy the look, then give it to what is selected next.
      "Mod-Alt-c": () => this.editor.commands.holdFormat(true),
      "Mod-Alt-v": () => {
        const held = heldFormat(this.editor.state);
        const allowed = this.options.allowed();
        if (!held || !allowed.edit) return false;
        return applyHeldFormat(this.editor, held, { lists: allowed.lists });
      },
      Escape: () => this.editor.commands.dropFormat(),
    };
  },

  addProseMirrorPlugins() {
    const { editor } = this;
    const { allowed } = this.options;
    return [
      new Plugin<HeldFormat | null>({
        key: formatPainterKey,
        state: {
          init: () => null,
          apply: (tr, held) => {
            const next = tr.getMeta(formatPainterKey) as HeldFormat | null | undefined;
            return next === undefined ? held : next;
          },
        },
        props: {
          attributes: (state): Record<string, string> => (heldFormat(state) ? { "data-format-brush": "" } : {}),
          handleDOMEvents: {
            mousedown: (view, event) => {
              if (event.button !== 0 || !heldFormat(view.state)) return false;
              // The drag may end outside the page; the look still lands on what it chose.
              window.addEventListener(
                "mouseup",
                () =>
                  window.setTimeout(() => {
                    if (view.isDestroyed) return;
                    const held = heldFormat(view.state);
                    const now = allowed();
                    if (!held || !now.edit) return;
                    applyHeldFormat(editor, held, { lists: now.lists });
                    if (!held.sticky) editor.commands.dropFormat();
                  }, 0),
                { once: true },
              );
              return false;
            },
          },
        },
      }),
    ];
  },
});
