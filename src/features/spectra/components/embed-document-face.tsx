"use client";

import { useMemo } from "react";
import { documentSections } from "../../../../shared/embed-sections";
import { documentContentToProseMirrorJson } from "../lenses/document-projection";
import { richContentFromProseMirror } from "../rich-content/prosemirror";
import { SpectraRichContent } from "./spectra-rich-content";

type Node = { type: string; attrs?: Record<string, unknown>; content?: Node[]; text?: string };

/** A picture in a document is named by its asset: shown, it needs the address it is read from. */
function readable(node: Node): Node {
  if (node.type === "image" && typeof node.attrs?.assetId === "string" && !String(node.attrs.src ?? "").startsWith("data:"))
    return { ...node, attrs: { ...node.attrs, src: `/api/spectra/assets/content?assetId=${encodeURIComponent(node.attrs.assetId)}` } };
  return node.content ? { ...node, content: node.content.map(readable) } : node;
}

/** How much of an undivided document a small embed lays out. */
const OPENING = 24;

/**
 * A document, or one of its sections, as it reads: its headings, lists,
 * tables, equations and pictures. Loaded on its own, as the conversion is the
 * document studio's.
 */
export default function EmbedDocumentFace({ content, sectionId, compact }: { content: Record<string, unknown>; sectionId?: string; compact: boolean }) {
  const ast = useMemo(() => {
    const doc = documentContentToProseMirrorJson(content) as unknown as Node;
    const blocks = doc.content ?? [];
    const section = sectionId ? documentSections(blocks).find((candidate) => candidate.id === sectionId) : undefined;
    const shown = section ? blocks.slice(section.from, section.to) : compact ? blocks.slice(0, OPENING) : blocks;
    // An embed inside the embedded document is not drawn again inside itself.
    return richContentFromProseMirror({ type: "doc", content: shown.filter((node) => node.type !== "spectraReference").map(readable) });
  }, [compact, content, sectionId]);
  if (!ast.blocks.length) return <p className="work-embed-empty">Nothing written yet</p>;
  return <SpectraRichContent ast={ast} className="work-embed-document-prose" />;
}
