"use client";

import { useContext, useMemo } from "react";
import { documentSections } from "../../../../shared/embed-sections";
import { foldText, headingIn, type WorkRegion } from "../anchors/locate";
import { documentContentToProseMirrorJson } from "../lenses/document-projection";
import { richContentFromProseMirror } from "../rich-content/prosemirror";
import { DEEPEST_EMBED, EmbedDepth } from "./embed-depth";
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
/** How much of a passage is shown when a heading opens it. */
const PASSAGE = 6;

const wordsOf = (node: Node): string => node.text ?? node.content?.map(wordsOf).join("") ?? "";

/** The block a region names, or a heading with what is under it. */
function passageIn(blocks: Node[], region: WorkRegion) {
  const wanted = headingIn(region.id);
  const at = blocks.findIndex((block) => block.attrs?.blockId === region.id);
  const start = at >= 0 ? at : blocks.findIndex((block) => block.type === "heading" && foldText(wordsOf(block)) === wanted);
  if (start < 0) return blocks.slice(0, PASSAGE);
  if (blocks[start]!.type !== "heading") return blocks.slice(start, start + 1);
  const next = blocks.findIndex((block, index) => index > start && block.type === "heading");
  return blocks.slice(start, Math.min(next < 0 ? blocks.length : next, start + PASSAGE));
}

/**
 * A document, or one of its sections, as it reads: its headings, lists,
 * tables, equations and pictures. Loaded on its own, as the conversion is the
 * document studio's.
 */
export default function EmbedDocumentFace({ content, title, sectionId, passage, compact }: { content: Record<string, unknown>; /** The name in the bar above, which the words don't say again. */ title?: string; sectionId?: string; /** Only this place in it. */ passage?: WorkRegion; compact: boolean }) {
  const depth = useContext(EmbedDepth) + 1;
  const ast = useMemo(() => {
    const doc = documentContentToProseMirrorJson(content) as unknown as Node;
    const blocks = doc.content ?? [];
    const section = sectionId ? documentSections(blocks).find((candidate) => candidate.id === sectionId) : undefined;
    const all = passage ? passageIn(blocks, passage) : section ? blocks.slice(section.from, section.to) : compact ? blocks.slice(0, OPENING) : blocks;
    const shown = title && all.length > 1 && all[0]!.type === "heading" && foldText(wordsOf(all[0]!)) === foldText(title) ? all.slice(1) : all;
    // What the document itself shows is part of it, down to a depth nobody could read.
    return richContentFromProseMirror({ type: "doc", content: shown.filter((node) => depth < DEEPEST_EMBED || node.type !== "spectraReference").map(readable) });
  }, [compact, content, depth, passage, sectionId, title]);
  if (!ast.blocks.length) return <p className="work-embed-empty">Nothing written yet</p>;
  return <EmbedDepth.Provider value={depth}><SpectraRichContent ast={ast} className="work-embed-document-prose" /></EmbedDepth.Provider>;
}
