"use client";

import { useEffect, useRef, useState, type CSSProperties, type HTMLAttributes, type Ref } from "react";
import { cleanOfficeHtml } from "../rich-content/clipboard";
import { createPortal } from "react-dom";
import { layerRoot } from "@/components/ui/layer-root";
import type { JSONContent } from "@tiptap/core";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import { SpectraTiptapAutocomplete } from "../compute/autocomplete";
import { fieldExtensions, INCOMING_META } from "../editor/field-extensions";
import { mergeRefs } from "../life/use-life";
import {
  nativePresentationParagraphs,
  presentationObjectParagraphs,
  presentationParagraphsAreNative,
  type PresentationObject,
  type PresentationParagraph,
} from "../presentation/model";
import type { CellLook } from "../presentation/table";
import {
  richContentFromProseMirror,
  richContentFromSlideParagraphs,
  richContentToProseMirror,
  richContentToSlideParagraphs,
  slideParagraphsAfterEdit,
} from "../rich-content";
import { useSpectraPreferences } from "../settings/preference-store";
import { RichTextFormatBar } from "./artifact-studio";
import { useEmbedHost, withEmbedHint } from "./embed-host";

/*
 * A slide's text box, written in place with the field every other editor
 * uses: the same marks, lists, checklists, quotes, code, links and equations,
 * the same command bar, local autocomplete, and Spectra's writing light.
 *
 * It stores what a deck stores: DrawingML paragraphs and runs. The editor
 * speaks the shared model, so a paragraph or run property the model does not
 * carry is kept by `slideParagraphsAfterEdit`, and a deck linked to a
 * PowerPoint file only ever receives text DrawingML can hold.
 */

/** The commands a linked PowerPoint text box has no place for. */
export const NATIVE_UNAVAILABLE_COMMANDS = ["Checklist", "Quote", "Inline code", "Inline equation", "Block equation"] as const;
const NATIVE_REASON = "PowerPoint text cannot hold this, so it stays out of linked decks.";

/** Paragraphs as the deck will hold them, so an echo of our own write is recognised. */
function paragraphsKey(paragraphs: readonly PresentationParagraph[]) {
  return JSON.stringify(presentationObjectParagraphs({ content: { text: "", paragraphs } } as unknown as PresentationObject));
}

function documentOf(paragraphs: readonly PresentationParagraph[]): JSONContent {
  return richContentToProseMirror(richContentFromSlideParagraphs(paragraphs));
}

type BarPlace = { left: number; top: number; below: boolean };

/** The bar just above a point (where the pointer let go), or below it near the top of the window. */
function barAt(x: number, y: number): BarPlace {
  const below = y < 72;
  return { left: Math.max(8, Math.min(x - 12, window.innerWidth - 320)), top: below ? y + 18 : y - 10, below };
}

/**
 * The formatting bar comes up for words selected, as Word's mini toolbar
 * does: just above where the pointer let go (or the selection's end, when
 * Shift and the arrows chose them), so it is a short move away. A caret on
 * its own, a right-click, scrolling or the selection going away put it away;
 * it stays while something in it has focus (the link form).
 */
function useSelectionBar(editor: Editor | null, host: { current: HTMLElement | null }, bar: { current: HTMLElement | null }, open: boolean) {
  const [place, setPlace] = useState<BarPlace | null>(null);
  useEffect(() => {
    if (!open || !editor) {
      setPlace(null);
      return;
    }
    const selected = () => !editor.state.selection.empty && editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to, " ").trim() !== "";
    const inBar = () => Boolean(bar.current?.contains(document.activeElement));
    const onSelection = () => {
      if (!selected() && !inBar()) setPlace(null);
    };
    let timer = 0;
    const onUp = (event: PointerEvent) => {
      window.removeEventListener("pointerup", onUp, true);
      if (event.button !== 0) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (selected()) setPlace(barAt(event.clientX, event.clientY));
      }, 0);
    };
    const onDown = (event: PointerEvent) => {
      if (event.button !== 0) return;
      setPlace(null);
      window.addEventListener("pointerup", onUp, true);
    };
    const onKey = (event: KeyboardEvent) => {
      if (!event.shiftKey || !selected()) return;
      const end = editor.view.coordsAtPos(editor.state.selection.head);
      setPlace(barAt(end.left, end.top));
    };
    const close = () => setPlace(null);
    const onScroll = (event: Event) => {
      if (!(event.target instanceof Node && bar.current?.contains(event.target))) close();
    };
    const element = host.current;
    element?.addEventListener("pointerdown", onDown);
    element?.addEventListener("keyup", onKey);
    element?.addEventListener("contextmenu", close);
    editor.on("selectionUpdate", onSelection);
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    window.addEventListener("resize", close);
    return () => {
      window.clearTimeout(timer);
      element?.removeEventListener("pointerdown", onDown);
      element?.removeEventListener("keyup", onKey);
      element?.removeEventListener("contextmenu", close);
      editor.off("selectionUpdate", onSelection);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("scroll", onScroll, { capture: true });
      window.removeEventListener("resize", close);
    };
  }, [bar, editor, host, open]);
  return place;
}

export type SlideTextFieldProps = Omit<HTMLAttributes<HTMLDivElement>, "onChange" | "onFocus" | "onBlur" | "autoFocus"> & {
  paragraphs: PresentationParagraph[];
  /** Locked objects and readers see the text without a caret. */
  editable: boolean;
  /** The deck is linked to a PowerPoint file: only what DrawingML holds is written. */
  native: boolean;
  /** Take the caret once the field is ready: at the end, where the pointer was, or over every word. */
  autoFocus?: boolean | "all" | { x: number; y: number };
  /** The look words take that say none of their own, such as the first ones in an empty table cell. */
  look?: CellLook;
  /** Shown faintly while the field is empty. */
  placeholder?: string;
  style?: CSSProperties;
  hostRef?: Ref<HTMLDivElement>;
  onChange: (paragraphs: PresentationParagraph[]) => void;
  /** The caret is in the box: its editor, for the tools that work on what is selected. */
  onFocus: (editor: Editor | null) => void;
  onBlur: () => void;
};

export function SlideTextField({
  paragraphs,
  editable,
  native,
  autoFocus = false,
  look,
  placeholder = "",
  style,
  hostRef,
  onChange,
  onFocus,
  onBlur,
  className,
  ...host
}: SlideTextFieldProps) {
  const { preferences } = useSpectraPreferences();
  const embedHost = useEmbedHost();
  const ownRef = useRef<HTMLDivElement | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);
  const paragraphsRef = useRef(paragraphs);
  const onChangeRef = useRef(onChange);
  const nativeRef = useRef(native);
  const lookRef = useRef(look);
  // What the field last showed or wrote, as the deck holds it.
  const keyRef = useRef(paragraphsKey(paragraphs));
  const focusedRef = useRef(false);
  const [active, setActive] = useState(false);
  const [initialContent] = useState(() => documentOf(paragraphs));
  useEffect(() => {
    paragraphsRef.current = paragraphs;
    onChangeRef.current = onChange;
    nativeRef.current = native;
    lookRef.current = look;
  });

  const emit = (editor: Editor) => {
    const edited = richContentToSlideParagraphs(richContentFromProseMirror(editor.getJSON()));
    let next = slideParagraphsAfterEdit(paragraphsRef.current, edited);
    if (nativeRef.current && !presentationParagraphsAreNative(next)) next = nativePresentationParagraphs(next);
    if (lookRef.current) {
      const { alignment, ...run } = lookRef.current;
      next = next.map((paragraph) => ({ ...(alignment ? { alignment } : {}), ...paragraph, runs: paragraph.runs.map((said) => ({ ...run, ...said })) }));
    }
    const key = paragraphsKey(next);
    if (key === keyRef.current) return;
    keyRef.current = key;
    onChangeRef.current(next);
  };

  const editor = useEditor({
    extensions: [
      ...fieldExtensions({ placeholder: editable ? withEmbedHint(placeholder, embedHost) : placeholder, host: () => ownRef.current, box: true }),
      SpectraTiptapAutocomplete.configure({
        enabled: preferences.writing.smartCompletion && editable,
        delayMs: preferences.writing.delayMs,
        surface: "slide_text",
      }),
    ],
    content: initialContent,
    editable,
    immediatelyRender: false,
    editorProps: {
      transformPastedHTML: cleanOfficeHtml,
      attributes: {
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": host["aria-label"] ?? "Slide text",
        ...(embedHost?.takes ? { "data-takes-embeds": "beside" } : {}),
        class: "spectra-prose spectra-prose-inherit presentation-object-copy outline-none",
      },
    },
    onUpdate: ({ editor: current, transaction }) => {
      // Only the person's own writing is a change; what came in is already stored.
      if (!focusedRef.current || transaction.getMeta(INCOMING_META)) return;
      emit(current);
    },
  });

  useEffect(() => {
    editor?.setEditable(editable, false);
  }, [editable, editor]);

  useEffect(() => {
    if (!autoFocus || !editable || !editor) return;
    const at = typeof autoFocus === "object" ? editor.view.posAtCoords({ left: autoFocus.x, top: autoFocus.y })?.pos : undefined;
    editor.commands.focus(autoFocus === "all" ? "all" : at ?? "end");
  }, [autoFocus, editable, editor]);

  // Someone else's text (a peer, Spectra, find and replace, undo in the
  // studio): apply only what differs, so a focused caret follows it.
  useEffect(() => {
    if (!editor) return;
    const key = paragraphsKey(paragraphs);
    if (key === keyRef.current) return;
    keyRef.current = key;
    const next = editor.schema.nodeFromJSON(documentOf(paragraphs));
    const current = editor.state.doc;
    const start = current.content.findDiffStart(next.content);
    if (start === null) return;
    const end = current.content.findDiffEnd(next.content)!;
    const overlap = start - Math.min(end.a, end.b);
    const endA = end.a + Math.max(0, overlap);
    const endB = end.b + Math.max(0, overlap);
    editor.view.dispatch(
      editor.state.tr
        .replace(start, endA, next.slice(start, endB))
        .setMeta(INCOMING_META, true)
        .setMeta("addToHistory", false),
    );
  }, [editor, paragraphs]);

  const within = (target: EventTarget | null) =>
    target instanceof Node && Boolean(ownRef.current?.contains(target) || barRef.current?.contains(target));

  const place = useSelectionBar(editor, ownRef, barRef, active && editable);

  return (
    <div
      {...host}
      ref={mergeRefs(ownRef, hostRef)}
      className={`${className ?? ""} presentation-text-field`.trim()}
      style={style}
      data-editing={active || undefined}
      onFocus={() => {
        if (focusedRef.current) return;
        focusedRef.current = true;
        setActive(true);
        onFocus(editor);
      }}
      onBlur={(event) => {
        if (within(event.relatedTarget)) return;
        focusedRef.current = false;
        setActive(false);
        onBlur();
      }}
      // The caret goes where the pointer is; the object is moved by its frame.
      onPointerDown={(event) => event.stopPropagation()}
    >
      <EditorContent editor={editor} className="presentation-text-field-content" />
      {place && editor
        ? createPortal(
            <div
              ref={barRef}
              className="presentation-text-bar"
              data-below={place.below || undefined}
              style={{ left: place.left, top: place.top }}
              // The bar is the field's own chrome: pressing it keeps the caret,
              // and nothing reaches the canvas behind it (React portals bubble).
              onMouseDown={(event) => {
                if (!(event.target instanceof HTMLInputElement)) event.preventDefault();
              }}
              onPointerDown={(event) => event.stopPropagation()}
              // Its focus and blur bubble to the field through the portal, so
              // moving into the link form is still writing in this text box.
              onClick={(event) => event.stopPropagation()}
            >
              <RichTextFormatBar
                editor={editor}
                label="Slide text formatting"
                unavailable={native ? { labels: NATIVE_UNAVAILABLE_COMMANDS, reason: NATIVE_REASON } : undefined}
              />
            </div>,
            layerRoot(),
          )
        : null}
    </div>
  );
}
