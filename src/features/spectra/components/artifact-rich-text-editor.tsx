"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { cleanOfficeHtml } from "../rich-content/clipboard";
import { EditorContent, useEditor } from "@tiptap/react";
import { toast } from "@/components/ui/toast";
import { describeFailure } from "@/components/ui/truthful-state";
import { embedCopies, settleCopy } from "../editor/embed-copies";
import { fieldExtensions, INCOMING_META } from "../editor/field-extensions";
import { SpectraReferenceNode } from "../editor/reference-citation-nodes";
import { fieldContent, fieldDocument, fieldValue, type FieldFormat } from "../editor/field-format";
import { targetAttrs } from "../collaboration/target-attributes";
import { RichTextFormatBar } from "./artifact-studio";
import { shouldEmitRichTextChange } from "./artifact-studio-value-utils";
import { useEmbedHost, useFieldTakesEmbeds, withEmbedHint } from "./embed-host";
import { useCopiedEmbeds } from "./use-copied-embeds";

export function ArtifactRichTextEditor({
  value,
  disabled,
  onChange,
  onFocus,
  path,
  placeholder = "Write something…",
  label,
  variant = "compact",
  format = "html",
  autoFocus = false,
  collapsible = false,
  resolveImageSrc,
  styles = false,
}: {
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
  onFocus?: () => void;
  path?: string;
  placeholder?: string;
  /** The field's accessible name. */
  label?: string;
  /** `bare` writes inside an object that is its own frame: a board note. */
  variant?: "planner" | "compact" | "card" | "bare";
  /** What the field stores: its editor's HTML, or Markdown. */
  format?: FieldFormat;
  /** Puts the caret at the end once the field opens. */
  autoFocus?: boolean;
  collapsible?: boolean;
  /** Shows a picture the value names in a way only the host can read. */
  resolveImageSrc?: (src: string) => string | undefined;
  /** Headings, text colour and highlight, as a document has (a board's words). */
  styles?: boolean;
}) {
  const onChangeRef = useRef(onChange);
  const valueRef = useRef(value);
  // The stored value the editor last showed or wrote.
  const contentKeyRef = useRef(value);
  const focusedRef = useRef(false);
  const typedWhileFocusedRef = useRef(false);
  const embedHost = useEmbedHost();
  // Among a question's, a card's or a task's words stand the artifacts embedded there.
  const holds = embedHost?.inText ? { containerId: embedHost.artifactId } : undefined;
  const copyEmbeds = useCopiedEmbeds(embedHost?.artifactId ?? "");
  const [initialContent] = useState(() => fieldContent(value, holds));
  const hostRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);
  useEffect(() => {
    valueRef.current = value;
  }, [value]);
  const emitRichTextChange = (next: string) => {
    if (
      !shouldEmitRichTextChange({
        committedValue: valueRef.current,
        nextHtml: next,
        typedWhileFocused: typedWhileFocusedRef.current,
      })
    ) {
      return;
    }
    onChangeRef.current(next);
    typedWhileFocusedRef.current = false;
  };
  const editor = useEditor({
    extensions: fieldExtensions({
      placeholder: disabled ? placeholder : withEmbedHint(placeholder, embedHost),
      host: () => hostRef.current,
      resolveImageSrc,
      more: holds ? [SpectraReferenceNode.configure({ stacks: false })] : [],
    }),
    content: initialContent,
    editable: !disabled,
    autofocus: autoFocus && variant !== "bare" ? "end" : false,
    immediatelyRender: variant === "bare" && typeof window !== "undefined",
    editorProps: {
      transformPastedHTML: cleanOfficeHtml,
      attributes: {
        role: "textbox",
        "aria-multiline": "true",
        ...(label ? { "aria-label": label } : {}),
        // "@" and a pasted link find their artifact here (use-embeds-into-page.ts).
        ...(embedHost?.takes ? { "data-takes-embeds": embedHost.inText ? "text" : "beside" } : {}),
        class:
          variant === "card"
            ? // 180px left a single-line answer floating in an almost empty
              // box; two of them pushed the note, tags and settings off screen.
              "spectra-prose min-h-[112px] px-6 py-6 text-center text-metric leading-snug outline-none"
            : variant === "planner"
              ? "spectra-prose min-h-[136px] px-4 py-3 text-ui leading-6 outline-none"
              : variant === "bare"
                ? "spectra-prose min-h-full outline-none"
                : "spectra-prose min-h-[62px] px-3 py-2 text-ui leading-5 outline-none",
      },
    },
    onFocus: () => {
      focusedRef.current = true;
      onFocus?.();
    },
    onBlur: ({ editor: current, event }) => {
      // Focus that goes to the field's own format bar is still the person
      // writing here: the bar's command comes back with it.
      const toBar = event.relatedTarget instanceof Node && Boolean(hostRef.current?.contains(event.relatedTarget));
      focusedRef.current = toBar;
      const next = fieldValue(current, format);
      contentKeyRef.current = next;
      emitRichTextChange(next);
      typedWhileFocusedRef.current = false;
    },
    onTransaction: ({ editor: current, transaction }) => {
      const brought = holds && transaction.docChanged && (transaction.getMeta("paste") || transaction.getMeta("uiEvent") === "drop") ? embedCopies(transaction.doc, holds.containerId, embedHost?.others(valueRef.current)) : [];
      if (!brought.length) return;
      // Pasted from another artifact or a second time: each gets a record of its own.
      void copyEmbeds(brought)
        .then((made) => {
          if (current.isDestroyed || !current.isEditable) return;
          const tr = current.state.tr;
          brought.forEach((copy, index) => settleCopy(tr, holds!.containerId, copy, made[index] ?? null));
          if (tr.docChanged) current.view.dispatch(tr.setMeta("addToHistory", false));
        })
        .catch((error) => toast.error(describeFailure(error, { fallback: "The embedded artifact could not be copied." }).message));
    },
    onUpdate: ({ editor: current }) => {
      // TipTap can emit hydrate updates before focus. Only human typing while
      // focused may dirty the parent studio.
      // A format bar button takes focus for a moment and gives it back with
      // its command: that change is the person's too.
      if (!focusedRef.current && !current.isFocused) return;
      focusedRef.current = true;
      typedWhileFocusedRef.current = true;
      const next = fieldValue(current, format);
      contentKeyRef.current = next;
      // Publish intent before remote props arrive; the parent coalesces durable saves.
      emitRichTextChange(next);
    },
  });

  useLayoutEffect(() => {
    // A board opens this field in a pointer event. Its caret must be ready
    // before the next keystroke, including when there is no next animation frame.
    if (variant !== "bare" || !autoFocus || !editor || editor.isDestroyed) return;
    editor.commands.setTextSelection(editor.state.doc.content.size);
    editor.view.focus();
  }, [autoFocus, editor, variant]);

  useFieldTakesEmbeds(editor, embedHost);

  useEffect(() => {
    editor?.setEditable(!disabled, false);
  }, [disabled, editor]);

  useEffect(() => {
    if (!editor) return;
    if (value === contentKeyRef.current) return;
    contentKeyRef.current = value;
    // Apply the incoming delta, rather than replacing the whole document, so
    // a focused caret follows the peer's insertions/deletions.
    const next = fieldDocument(editor.schema, value, embedHost?.inText ? { containerId: embedHost.artifactId } : undefined);
    const current = editor.state.doc;
    const start = current.content.findDiffStart(next.content);
    if (start === null) return;
    const end = current.content.findDiffEnd(next.content)!;
    const overlap = start - Math.min(end.a, end.b);
    const endA = end.a + Math.max(0, overlap);
    const endB = end.b + Math.max(0, overlap);
    editor.view.dispatch(editor.state.tr
      .replace(start, endA, next.slice(start, endB))
      .setMeta("preventUpdate", true)
      .setMeta(INCOMING_META, true)
      .setMeta("addToHistory", false));
    typedWhileFocusedRef.current = false;
  }, [editor, embedHost, value]);

  return (
    <div
      ref={hostRef}
      className="spectra-planner-description spectra-rich-text-editor"
      data-disabled={disabled || undefined}
      data-rich-text-variant={variant}
      data-rich-text-collapsible={collapsible || undefined}
      data-spectra-hidden-target={collapsible ? "true" : undefined}
      {...(path ? targetAttrs(path) : {})}
    >
      <RichTextFormatBar editor={editor} disabled={disabled} withTextStyle={styles} paints={styles} />
      <EditorContent editor={editor} />
    </div>
  );
}

