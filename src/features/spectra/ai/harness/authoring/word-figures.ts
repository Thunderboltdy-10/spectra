import { documentBlocksFromJson } from "../../../../../../shared/document-projection.mjs";
import type { PmNode } from "./markdown";
import { record } from "./shared";

export type DrawnFigure = { src: string; assetId: string; mediaType: string; widthEmu: number; heightEmu: number };

/**
 * A figure written into a Word file, drawn as a picture in its place: Word has
 * no live drawing, and the page then shows exactly what the file holds.
 * Anything else passes through as it is.
 */
export async function withFiguresDrawn(content: Record<string, unknown>, draw: (figure: { title: string; html: string }) => Promise<DrawnFigure>) {
  const doc = record(content.tiptap) as unknown as PmNode;
  if (!Object.keys(record(content.nativeBinding)).length || !doc.content?.some((node) => node.type === "visual")) return content;
  const nodes = await Promise.all(doc.content.map(async (node): Promise<PmNode> => {
    if (node.type !== "visual") return node;
    const html = String(node.attrs?.html ?? "");
    const title = String(node.attrs?.title ?? "").trim();
    const alt = title || /\saria-label\s*=\s*"([^"]+)"/i.exec(html)?.[1] || "Figure";
    return { type: "paragraph", attrs: { blockId: node.attrs?.blockId }, content: [{ type: "image", attrs: { ...(await draw({ title: alt, html })), alt } }] };
  }));
  const tiptap = { ...doc, content: nodes };
  return { ...content, tiptap, blocks: documentBlocksFromJson(tiptap) };
}
