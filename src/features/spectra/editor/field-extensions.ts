import { Autocorrect } from "./autocorrect";
import type { AnyExtension } from "@tiptap/core";
import { Extension, getStyleProperty, mergeAttributes } from "@tiptap/core";
import Highlight from "@tiptap/extension-highlight";
import { Image } from "@tiptap/extension-image";
import TiptapLink from "@tiptap/extension-link";
import { Table } from "@tiptap/extension-table";
import { TableCell } from "@tiptap/extension-table-cell";
import { TableHeader } from "@tiptap/extension-table-header";
import { TableRow } from "@tiptap/extension-table-row";
import { LinkOpener } from "./link-opener";
import { QuietPlaceholder } from "./quiet-placeholder";
import { TaskItem } from "@tiptap/extension-task-item";
import { TaskList } from "@tiptap/extension-task-list";
import TextAlign from "@tiptap/extension-text-align";
import { Color, FontFamily, FontSize, TextStyle } from "@tiptap/extension-text-style";
import Underline from "@tiptap/extension-underline";
import StarterKit from "@tiptap/starter-kit";
import { AiTextResolve } from "./ai-text-resolve";
import { Callout } from "./callout-node";
import { Equation, InlineEquation } from "./equation-node";
import { LIST_FILLER } from "../rich-content/prosemirror";

/** A change that came in through a field's value: someone else's text (a peer's, or Spectra's). */
export const INCOMING_META = "spectraIncomingValue";

const PastedHighlight = Highlight.extend({
  parseHTML() {
    return [
      ...(this.parent?.() ?? []),
      {
        style: "background-color",
        getAttrs: (color) => color && color !== "transparent" ? { color } : false,
      },
    ];
  },
  renderHTML({ HTMLAttributes }) {
    const color = HTMLAttributes["data-color"];
    return ["mark", mergeAttributes(this.options.HTMLAttributes, HTMLAttributes,
      typeof color === "string" ? { style: `background-color: color-mix(in srgb, ${color} 45%, transparent); color: inherit` } : {},
    ), 0];
  },
});

const SCALED_SIZE = /^calc\(var\(--rich-pt,\s*1pt\)\s*\*\s*([\d.]+)\)$/;

/**
 * A run's size in points of the surface it is on. A slide drawn smaller than
 * its own size (a thumbnail, the canvas in a narrow window) sets `--rich-pt`
 * to one of its points, so a 24pt run is 24 of them wherever it is shown, as
 * the shared renderer draws it. The stored value stays `24pt`.
 */
export const ScaledFontSize = FontSize.extend({
  addGlobalAttributes() {
    return [
      {
        types: this.options.types,
        attributes: {
          fontSize: {
            default: null,
            parseHTML: (element) => {
              const value = getStyleProperty(element, "font-size") ?? element.style.fontSize;
              const scaled = typeof value === "string" ? value.match(SCALED_SIZE) : null;
              return scaled ? `${scaled[1]}pt` : value || null;
            },
            renderHTML: (attributes) => {
              const size = typeof attributes.fontSize === "string" ? attributes.fontSize : "";
              if (!size) return {};
              const points = size.match(/^([\d.]+)pt$/);
              return { style: `font-size: ${points ? `calc(var(--rich-pt, 1pt) * ${points[1]})` : size}` };
            },
          },
        },
      },
    ];
  },
});

/**
 * Marks the empty line a field puts at the top of a list item that opens with
 * a deeper list or a block, so it is told apart from an empty bullet someone
 * left there (`richContentFromProseMirror` drops it). A line split from it is
 * an ordinary line.
 */
export const ListFiller = Extension.create({
  name: "listFiller",
  addGlobalAttributes() {
    return [
      {
        types: ["paragraph"],
        attributes: {
          [LIST_FILLER]: {
            default: null,
            keepOnSplit: false,
            parseHTML: (element) => (element.hasAttribute("data-list-filler") ? true : null),
            renderHTML: (attributes) => (attributes[LIST_FILLER] ? { "data-list-filler": "" } : {}),
          },
        },
      },
    ];
  },
});

/** A picture source a field may load as it is. */
const SHOWABLE_SRC = /^(https:|http:|blob:|data:image\/|\/(?!\/))/i;

/**
 * A picture in a field. A field keeps every picture it is given as itself,
 * so editing the words around one never drops it. `resolveSrc` shows a
 * picture stored under a name only the field's host can read (a OneNote
 * paragraph's picture); the stored `src` keeps that name. A picture nothing
 * can show reads as its description.
 */
export const FieldImage = Image.extend<{ resolveSrc?: (src: string) => string | undefined } & ReturnType<NonNullable<typeof Image.config.addOptions>>>({
  addOptions() {
    return { ...this.parent!(), inline: true, allowBase64: true, resolveSrc: undefined };
  },
  renderHTML({ HTMLAttributes }) {
    const src = String(HTMLAttributes.src ?? "");
    const shown = this.options.resolveSrc?.(src) ?? (SHOWABLE_SRC.test(src) ? src : undefined);
    if (!shown) return ["span", { class: "field-image-missing", "data-src": src }, String(HTMLAttributes.alt || "Picture")];
    return ["img", mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, { src: shown, draggable: "false" })];
  },
});

export type FieldExtensionOptions = {
  placeholder: string;
  /** Shows a picture the field holds under a name only its host can read. */
  resolveImageSrc?: (src: string) => string | undefined;
  /** Where the field is: Spectra's words resolve from a blur while it writes the region around it. */
  host: () => Element | null;
  /**
   * A text box rather than a page: no headings or rules (its size is the
   * box's), and no empty line kept after a closing list or quote, which a box
   * would store as a paragraph of its own.
   */
  box?: boolean;
  /** What only this field holds: the artifacts embedded in a question, a card or a task. */
  more?: AnyExtension[];
};

/**
 * The text schema every field shares with a document: the same marks, lists,
 * checklists, callouts, styled runs, alignment and equations, so nothing a
 * field is given is dropped when it opens.
 */
export function fieldExtensions({ placeholder, host, box = false, more = [], resolveImageSrc }: FieldExtensionOptions): AnyExtension[] {
  return [
    StarterKit.configure({ link: false, underline: false, ...(box ? { heading: false, horizontalRule: false, trailingNode: false } : {}) }),
    Underline,
    TiptapLink.configure({ openOnClick: false, autolink: true, defaultProtocol: "https" }),
    LinkOpener,
    TaskList,
    TaskItem.configure({ nested: true }),
    Callout,
    ListFiller,
    TextStyle,
    FontFamily,
    ScaledFontSize,
    Color,
    PastedHighlight.configure({ multicolor: true }),
    TextAlign.configure({ types: ["heading", "paragraph"] }),
    Equation,
    InlineEquation,
    // Pictures and tables a field is given stay themselves while its words are edited.
    FieldImage.configure({ resolveSrc: resolveImageSrc }),
    Table.configure({ resizable: false }),
    TableRow,
    TableHeader,
    TableCell,
    ...more,
    QuietPlaceholder.configure({ placeholder }),
    Autocorrect,
    // Spectra's words resolve from a slight blur while it writes this field (MOTION.md).
    AiTextResolve.configure({
      writing: () => Boolean(host()?.closest('[data-ai-region="true"]')),
      remote: (transaction) => transaction.getMeta(INCOMING_META) === true,
    }),
  ] as AnyExtension[];
}
