"use client";

import { Node, mergeAttributes } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { useState } from "react";
import { Bookmark, Loader2, Trash2 } from "@/components/icons/glyph-icons";
import { IconButton } from "@/components/ui/icon-button";
import { toast } from "@/components/ui/toast";
import { readConvexError } from "../../../../shared/convex-error.mjs";
import { VisualFrame } from "../components/visual-frame";
import { WIDGET_LIMITS } from "../widgets/widget-document";

/*
 * A visual drawn straight into a document: a figure whose HTML the page keeps
 * itself, so it is no artifact and takes no place in the Library. One press
 * makes it one, and it then becomes an ordinary embed.
 */

/** Makes the visual at a position an artifact and puts its embed in its place. */
export type SaveVisual = (visual: { title: string; html: string }, position: () => number | undefined) => Promise<void>;

export type VisualStorage = { save: SaveVisual | null };

function VisualNodeView({ node, selected, editor, getPos, deleteNode }: NodeViewProps) {
  const title = String(node.attrs.title ?? "") || "Visual";
  const html = String(node.attrs.html ?? "").slice(0, WIDGET_LIMITS.maxHtmlChars);
  const [saving, setSaving] = useState(false);
  const onSave = async () => {
    const save = (editor.storage as unknown as { visual?: VisualStorage }).visual?.save;
    if (!save || saving) return;
    setSaving(true);
    try {
      await save({ title, html }, () => (typeof getPos === "function" ? getPos() : undefined));
    } catch (error) {
      toast.error(readConvexError(error).message || "This visual couldn't be saved. Try again.");
      setSaving(false);
    }
  };
  return (
    <NodeViewWrapper as="figure" className="document-visual" data-document-visual="" data-selected={selected || undefined} contentEditable={false}>
      <VisualFrame title={title} html={html} />
      {/* Its name; what can be done with it only where the page is edited (spectra-embeds.css). */}
      <figcaption className="document-visual-bar">
        <span className="document-visual-name" data-drag-handle="" title={title}>{title}</span>
        <span className="document-visual-actions" data-visual-actions="">
          <button type="button" className="document-visual-save" onClick={() => void onSave()} disabled={saving}>
            {saving ? <Loader2 className="animate-spin" aria-hidden /> : <Bookmark aria-hidden />}
            Save as artifact
          </button>
          <IconButton label="Remove" icon={<Trash2 aria-hidden />} size="compact" onClick={() => editor.isEditable && deleteNode()} />
        </span>
      </figcaption>
    </NodeViewWrapper>
  );
}

export const VisualNode = Node.create<Record<string, never>, VisualStorage>({
  name: "visual",
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,

  addStorage() {
    return { save: null };
  },

  addAttributes() {
    return {
      title: {
        default: "",
        parseHTML: (element) => element.getAttribute("data-title") ?? "",
        renderHTML: (attributes) => ({ "data-title": String(attributes.title ?? "") }),
      },
      html: {
        default: "",
        parseHTML: (element) => (element.getAttribute("data-html") ?? "").slice(0, WIDGET_LIMITS.maxHtmlChars),
        renderHTML: (attributes) => ({ "data-html": String(attributes.html ?? "") }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "figure[data-document-visual]" }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return ["figure", mergeAttributes(HTMLAttributes, { "data-document-visual": "", contenteditable: "false" }), ["figcaption", {}, String(node.attrs.title || "Visual")]];
  },

  renderText({ node }) {
    return String(node.attrs.title ?? "");
  },

  addNodeView() {
    const render = ReactNodeViewRenderer(VisualNodeView);
    return (props) => {
      const view = render(props);
      // Its buttons are its own; the page never sees their presses or keys.
      const own = view.stopEvent?.bind(view);
      view.stopEvent = (event: Event) =>
        (event.target instanceof Element && Boolean(event.target.closest("[data-visual-actions]"))) || Boolean(own?.(event));
      return view;
    };
  },
});
