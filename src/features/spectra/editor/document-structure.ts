import { listItemAt, stepListItem } from "./list-lines";
import { Extension, Mark, Node, mergeAttributes, type CommandProps } from "@tiptap/core";
import { Selection, TextSelection } from "@tiptap/pm/state";

/**
 * Document structure the page canvas needs.
 *
 * A writer who asks for a page break means *this text starts on the next page*
 * — in the editor, in print, and in the PDF copy. A horizontal rule dressed up
 * as a break is the kind of lie this file exists to avoid, so both breaks are
 * real nodes with real print behaviour (`break-after: page` in
 * `spectra-document.css`), and both are visible while writing.
 *
 * Paragraph frames (border, shading, space after) are global attributes rather
 * than a wrapper node. That matters for fidelity: they are paragraph properties
 * in Word too (`w:pBdr`, `w:shd`, `w:spacing`), so a paragraph keeps its
 * identity — and its stable block id — when a writer boxes or shades it.
 */

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    spectraBreaks: {
      insertPageBreak: () => ReturnType;
      insertSectionBreak: () => ReturnType;
    };
    spectraParagraphFrame: {
      /** `none | all | top | bottom | left` — matches the workbar's options. */
      setParagraphBorder: (border: string) => ReturnType;
      setParagraphShading: (shading: string | null) => ReturnType;
      /** Space after the paragraph, in points. */
      setParagraphSpacing: (points: number) => ReturnType;
      /** Space before the paragraph, in points. */
      setParagraphSpacingBefore: (points: number) => ReturnType;
      /** First line in points: above zero indents it, below zero hangs the rest. */
      setParagraphFirstLine: (points: number) => ReturnType;
      /** Line spacing as a multiple: 1, 1.15, 1.5, 2. */
      setParagraphLineSpacing: (multiple: number) => ReturnType;
      /** The named paragraph style — Word's `w:pStyle` by another name. */
      setParagraphStyle: (style: string | null) => ReturnType;
      /** Gives the paragraphs in the selection one of the document's Word styles. */
      setWordStyle: (styleId: string) => ReturnType;
      /** Moves the whole block one place up (-1) or down (+1). */
      moveBlock: (direction: number) => ReturnType;
      /** Moves the left indent by one step, clamped to 0–8. */
      shiftParagraphIndent: (steps: number) => ReturnType;
    };
  }
}

/** Character shapes Word has and Markdown doesn't. Each is a mark, so a run keeps its own. */
function characterMark(name: string, tag: string, style: string, excludes?: string) {
  return Mark.create({
    name,
    ...(excludes ? { excludes } : {}),
    parseHTML() {
      return [{ tag: `${tag}[data-mark="${name}"]` }, ...(tag === "span" ? [] : [{ tag }])];
    },
    renderHTML({ HTMLAttributes }) {
      return [tag, mergeAttributes(HTMLAttributes, { "data-mark": name, ...(style ? { style } : {}) }), 0];
    },
  });
}

export const Superscript = characterMark("superscript", "sup", "", "subscript");
export const Subscript = characterMark("subscript", "sub", "", "superscript");
export const SmallCaps = characterMark("smallCaps", "span", "font-variant:small-caps");
export const AllCaps = characterMark("allCaps", "span", "text-transform:uppercase");

export const PageBreak = Node.create({
  name: "pageBreak",
  group: "block",
  atom: true,
  selectable: true,
  parseHTML() {
    return [{ tag: "div[data-page-break]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-page-break": "true",
        class: "spectra-page-break",
        role: "separator",
        "aria-label": "Page break",
      }),
    ];
  },
  addCommands() {
    return {
      insertPageBreak:
        () =>
        ({ commands }) =>
          commands.insertContent({ type: this.name }),
    };
  },
  addKeyboardShortcuts() {
    return {
      "Mod-Enter": () => this.editor.commands.insertPageBreak(),
    };
  },
});

export const SectionBreak = Node.create({
  name: "sectionBreak",
  group: "block",
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      // A section can carry its own page setup later; the label is what a
      // writer sees on the break itself so the document explains itself.
      label: {
        default: "New section",
        parseHTML: (element) => element.getAttribute("data-section-label") ?? "New section",
        renderHTML: ({ label }) => ({ "data-section-label": label }),
      },
    };
  },
  parseHTML() {
    return [{ tag: "div[data-section-break]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-section-break": "true",
        class: "spectra-section-break",
        role: "separator",
      }),
    ];
  },
  addCommands() {
    return {
      insertSectionBreak:
        () =>
        ({ commands }) =>
          commands.insertContent({ type: this.name }),
    };
  },
});

/** One indent step: half an inch, Word's default tab, in points. */
const INDENT_STEP = 36;

const FRAMED_TYPES = ["paragraph", "heading", "blockquote"] as const;

/** A style Spectra names itself: the built-in caption, or one a writer saved ("style:…"). */
const isSpectraNamedStyle = (value: string) => value === "caption" || value.startsWith("style:");

/** The paragraph format a Word style decides; a paragraph that changes style starts without it. */
const STYLE_DECIDED_ATTRIBUTES = [
  "textAlign", "lineSpacing", "spacingAfter", "spacingBefore", "firstLineIndent", "indentLevel", "frameBorder", "frameShading",
] as const;

export const ParagraphFrame = Extension.create<Record<string, never>, { nextStyle: Map<string, string | null>; defaultStyle: string | null }>({
  name: "spectraParagraphFrame",
  // Ahead of the paragraph node's own Mod-Alt-0, which knows no Word styles.
  priority: 110,
  addStorage() {
    // Filled by the page from the document's Word styles: the style Enter
    // gives the next paragraph (`w:next`), null for the default style, and
    // the document's body style.
    return { nextStyle: new Map<string, string | null>(), defaultStyle: null };
  },
  addGlobalAttributes() {
    return [
      {
        // A Word list paragraph opens as its own one-item list; its Word level
        // (`w:ilvl`) shows as the nesting indent it has in Word.
        types: ["bulletList", "orderedList"],
        attributes: {
          listLevel: {
            default: null,
            parseHTML: (element) => {
              const value = Number(element.getAttribute("data-list-level"));
              return Number.isInteger(value) && value > 0 && value <= 8 ? value : null;
            },
            renderHTML: (attributes) =>
              attributes.listLevel ? { "data-list-level": String(attributes.listLevel) } : {},
          },
        },
      },
      {
        // Word's outline number for a heading ("2.1"). Word keeps numbering
        // it, so the page only shows it and a split never copies it.
        types: ["heading"],
        attributes: {
          headingNumber: {
            default: null,
            keepOnSplit: false,
            parseHTML: (element) => element.getAttribute("data-number") || null,
            renderHTML: (attributes) =>
              typeof attributes.headingNumber === "string" && attributes.headingNumber
                ? { "data-number": attributes.headingNumber }
                : {},
          },
        },
      },
      {
        // A Word paragraph style ("Body Text", "Caption"): the page draws its
        // font and spacing, and Enter carries it to the next paragraph.
        types: ["paragraph"],
        attributes: {
          styleId: {
            default: null,
            // Spectra's own named styles share the attribute ("caption", "style:…"); they are not Word's.
            parseHTML: (element) => {
              const value = element.getAttribute("data-style");
              return value && !isSpectraNamedStyle(value) ? value : null;
            },
            renderHTML: (attributes) =>
              typeof attributes.styleId === "string" && attributes.styleId
                ? { "data-style": attributes.styleId }
                : {},
          },
        },
      },
      {
        types: [...FRAMED_TYPES],
        attributes: {
          frameBorder: {
            default: null,
            parseHTML: (element) => element.getAttribute("data-border"),
            renderHTML: (attributes) =>
              attributes.frameBorder && attributes.frameBorder !== "none"
                ? { "data-border": attributes.frameBorder }
                : {},
          },
          frameShading: {
            default: null,
            parseHTML: (element) => element.getAttribute("data-shading"),
            renderHTML: (attributes) =>
              attributes.frameShading
                ? {
                    "data-shading": attributes.frameShading,
                    // White shading is Word's page colour: on Spectra's paper it draws nothing.
                    ...(/^#?f{3}(?:f{3})?$/iu.test(String(attributes.frameShading).trim())
                      ? {}
                      : { style: `background-color:${attributes.frameShading}` }),
                  }
                : {},
          },
          spacingAfter: {
            default: null,
            parseHTML: (element) => {
              const value = Number(element.getAttribute("data-spacing-after") ?? NaN);
              return Number.isFinite(value) && value >= 0 ? value : null;
            },
            // No space is a choice too: the paragraph's style may give it some.
            renderHTML: (attributes) =>
              typeof attributes.spacingAfter === "number"
                ? {
                    "data-spacing-after": String(attributes.spacingAfter),
                    style: `margin-bottom:${attributes.spacingAfter}pt`,
                  }
                : {},
          },
          // Word indents a paragraph with `w:ind`, not with spaces or a nested
          // list, so Spectra does the same: a step count on the paragraph. It
          // survives a copy, it is legible in the JSON, and Increase indent on a
          // plain paragraph stops being the no-op it used to be.
          spacingBefore: {
            default: null,
            parseHTML: (element) => {
              const value = Number(element.getAttribute("data-spacing-before") ?? NaN);
              return Number.isFinite(value) && value >= 0 ? value : null;
            },
            renderHTML: (attributes) =>
              typeof attributes.spacingBefore === "number"
                ? {
                    "data-spacing-before": String(attributes.spacingBefore),
                    style: `margin-top:${attributes.spacingBefore}pt`,
                  }
                : {},
          },
          firstLineIndent: {
            default: null,
            parseHTML: (element) => {
              const value = Number(element.getAttribute("data-first-line"));
              return Number.isFinite(value) && value !== 0 ? value : null;
            },
            renderHTML: (attributes) => {
              const first = Number(attributes.firstLineIndent);
              if (!first) return {};
              // A hanging line hangs back out of the paragraph's own indent, as in Word; only one without any needs room made.
              const room = Math.max(0, -first - Math.max(0, Number(attributes.indentLevel) || 0) * INDENT_STEP);
              return {
                "data-first-line": String(first),
                style: `text-indent:${first}pt${room ? `;padding-left:${room}pt` : ""}`,
              };
            },
          },
          // From Word: this paragraph only holds a page break, or starts a new page.
          pageBreak: {
            default: null,
            parseHTML: (element) => (element.hasAttribute("data-word-page-break") ? true : null),
            renderHTML: (attributes) =>
              attributes.pageBreak
                ? { "data-word-page-break": "true", class: "spectra-page-break" }
                : {},
          },
          pageBreakBefore: {
            default: null,
            parseHTML: (element) => (element.hasAttribute("data-page-break-before") ? true : null),
            renderHTML: (attributes) =>
              attributes.pageBreakBefore ? { "data-page-break-before": "true" } : {},
          },
          indentLevel: {
            default: null,
            parseHTML: (element) => {
              const value = Number(element.getAttribute("data-indent"));
              return Number.isFinite(value) && value > 0 ? value : null;
            },
            renderHTML: (attributes) =>
              attributes.indentLevel
                ? { "data-indent": String(attributes.indentLevel) }
                : {},
          },
          // Line spacing is a paragraph property here for the same reason it is
          // one in Word (`w:spacing/@w:line`). TipTap's own line-height sets a
          // text mark, which would leave two halves of a sentence on different
          // leading — a bug a writer would have to undo by hand.
          lineSpacing: {
            default: null,
            parseHTML: (element) => {
              const value = Number(element.getAttribute("data-line-spacing"));
              return Number.isFinite(value) && value > 0 ? value : null;
            },
            renderHTML: (attributes) =>
              attributes.lineSpacing
                ? {
                    "data-line-spacing": String(attributes.lineSpacing),
                    // The number other apps read; the page takes it as Word does,
                    // a multiple of the font's own line (spectra-prose.css).
                    style: `line-height:${attributes.lineSpacing};--line-spacing:${attributes.lineSpacing}`,
                  }
                : {},
          },
          // From Word: a list's items close up to one another, whatever space their style asks for.
          closeUp: {
            default: null,
            parseHTML: (element) => (element.hasAttribute("data-close-up") ? true : null),
            renderHTML: (attributes) => (attributes.closeUp ? { "data-close-up": "true" } : {}),
          },
          // The named style. One attribute, so a caption stays a caption when
          // it is copied, and a style a writer defines is a name the document
          // carries rather than a bundle of inline properties nobody can find
          // again. It is the same idea as `w:pStyle`.
          blockStyle: {
            default: null,
            parseHTML: (element) => {
              const value = element.getAttribute("data-style");
              return value && isSpectraNamedStyle(value) ? value : null;
            },
            renderHTML: (attributes) =>
              attributes.blockStyle ? { "data-style": attributes.blockStyle } : {},
          },
        },
      },
    ];
  },
  addCommands() {
    /** Applies one paragraph property to every framed block in the selection. */
    const patch =
      (attributes: Record<string, unknown> | ((attrs: Record<string, unknown>) => Record<string, unknown>)) =>
      ({ state, tr, dispatch }: CommandProps) => {
        const { from, to } = state.selection;
        let touched = false;
        state.doc.nodesBetween(from, to, (node, position) => {
          if (!FRAMED_TYPES.includes(node.type.name as (typeof FRAMED_TYPES)[number])) return;
          tr.setNodeMarkup(position, undefined, { ...node.attrs, ...(typeof attributes === "function" ? attributes(node.attrs) : attributes) });
          touched = true;
        });
        if (touched && dispatch) dispatch(tr);
        return touched;
      };
    return {
      setParagraphBorder: (border: string) => patch({ frameBorder: border === "none" ? null : border }),
      setParagraphShading: (shading: string | null) => patch({ frameShading: shading }),
      setParagraphSpacing: (points: number) => patch({ spacingAfter: points >= 0 ? points : null }),
      setParagraphSpacingBefore: (points: number) => patch({ spacingBefore: points >= 0 ? points : null }),
      // Word keeps a hanging line as an indent the first line comes back out of, so the two move together.
      setParagraphFirstLine: (points: number) => patch((attrs) => {
        const steps = (value: unknown) => Math.ceil(Math.max(0, -Number(value) || 0) / INDENT_STEP);
        const level = (Number(attrs.indentLevel) || 0) + steps(points) - (Number(attrs.indentLevel) > 0 ? steps(attrs.firstLineIndent) : 0);
        return { firstLineIndent: points !== 0 ? points : null, indentLevel: level || null };
      }),
      setParagraphLineSpacing: (multiple: number) =>
        patch({ lineSpacing: multiple > 0 ? multiple : null }),
      setParagraphStyle: (style: string | null) => patch({ blockStyle: style }),
      // A paragraph that takes a Word style takes all of it: the spacing and
      // alignment the old style or a direct format decided are dropped, as
      // Word does when a style is chosen from its gallery.
      setWordStyle:
        (styleId: string) =>
        ({ state, tr, dispatch }: CommandProps) => {
          const { from, to } = state.selection;
          let touched = false;
          state.doc.nodesBetween(from, to, (node, position) => {
            if (node.type.name !== "paragraph") return;
            const attrs: Record<string, unknown> = { ...node.attrs, styleId };
            for (const name of STYLE_DECIDED_ATTRIBUTES) if (name in attrs) attrs[name] = null;
            tr.setNodeMarkup(position, undefined, attrs);
            touched = true;
          });
          if (touched && dispatch) dispatch(tr);
          return touched;
        },
      shiftParagraphIndent:
        (steps: number) =>
        ({ state, tr, dispatch }: CommandProps) => {
          const { from, to } = state.selection;
          let touched = false;
          state.doc.nodesBetween(from, to, (node, position) => {
            if (!FRAMED_TYPES.includes(node.type.name as (typeof FRAMED_TYPES)[number])) return;
            const current = Number(node.attrs.indentLevel) || 0;
            // Negative levels are real: a Word style may set the paragraph out
            // into the left margin, and the file keeps that geometry. Clamping
            // the step at zero would drag such a paragraph back on the first
            // click and write the change into the document.
            const next = Math.max(-8, Math.min(8, current + steps));
            if (next === current) return;
            tr.setNodeMarkup(position, undefined, {
              ...node.attrs,
              indentLevel: next !== 0 ? next : null,
            });
            touched = true;
          });
          if (touched && dispatch) dispatch(tr);
          return touched;
        },
      // Reordering by moving one block, rather than by cutting and pasting it.
      // The block keeps its identity — and its stable id — so a comment or an
      // AI change anchored to it survives the move.
      moveBlock:
        (direction: number) =>
        ({ state, tr, dispatch }: CommandProps) => {
          const { $from } = state.selection;
          if ($from.depth < 1) return false;
          // In a list the line is the item, as it is in Word.
          const item = listItemAt(state.doc, $from.pos);
          if (item !== null) {
            if (!stepListItem(tr, item, direction < 0 ? -1 : 1)) return false;
            if (dispatch) dispatch(tr.scrollIntoView());
            return true;
          }
          const from = $from.before(1);
          const node = state.doc.nodeAt(from);
          if (!node) return false;
          const index = state.doc.resolve(from).index(0);
          const neighbourIndex = index + (direction < 0 ? -1 : 1);
          if (neighbourIndex < 0 || neighbourIndex >= state.doc.childCount) return false;
          const neighbour = state.doc.child(neighbourIndex);
          const target = direction < 0 ? from - neighbour.nodeSize : from + neighbour.nodeSize;
          tr.delete(from, from + node.nodeSize);
          tr.insert(target, node);
          tr.setSelection(TextSelection.near(tr.doc.resolve(target + 1)));
          if (dispatch) dispatch(tr.scrollIntoView());
          return true;
        },
    };
  },
  addKeyboardShortcuts() {
    const boundary = (end: boolean, extend = false) => {
      const { state, view } = this.editor;
      const target = end ? Selection.atEnd(state.doc) : Selection.atStart(state.doc);
      const selection = extend ? TextSelection.between(state.selection.$anchor, target.$head) : target;
      // Keep native document navigation and the editing state in the same
      // transaction, including an Enter pressed immediately afterward.
      view.dispatch(state.tr.setSelection(selection).scrollIntoView());
      return true;
    };
    return {
      // Enter at the end of a styled Word paragraph (a title, a caption) starts
      // the paragraph Word would: the style's "next" style, with none of the
      // spacing or alignment the old style decided.
      Enter: () => {
        const { selection } = this.editor.state;
        const { $from } = selection;
        const parent = $from.parent;
        const style = parent.attrs.styleId;
        if (!selection.empty || parent.type.name !== "paragraph" || $from.depth !== 1) return false;
        if (typeof style !== "string" || !style || $from.parentOffset !== parent.content.size) return false;
        const next = this.storage.nextStyle.get(style);
        if (next === undefined || next === style) return false;
        return this.editor
          .chain()
          .splitBlock()
          .command(({ tr }) => {
            const position = tr.selection.$from.before();
            tr.setNodeAttribute(position, "styleId", next);
            for (const name of STYLE_DECIDED_ATTRIBUTES)
              if (tr.doc.nodeAt(position)?.attrs[name] != null) tr.setNodeAttribute(position, name, null);
            return true;
          })
          .run();
      },
      // Word's "Normal" from the keyboard: in a Word document the paragraph
      // takes the body style itself, not just the shape of a paragraph.
      "Mod-Alt-0": () => {
        const body = this.storage.defaultStyle;
        if (!body) return false;
        return this.editor.chain().setParagraph().setWordStyle(body).run();
      },
      "Alt-Shift-ArrowUp": () => this.editor.commands.moveBlock(-1),
      "Alt-Shift-ArrowDown": () => this.editor.commands.moveBlock(1),
      "Mod-Home": () => boundary(false),
      "Mod-End": () => boundary(true),
      "Mod-Shift-Home": () => boundary(false, true),
      "Mod-Shift-End": () => boundary(true, true),
    };
  },
});
