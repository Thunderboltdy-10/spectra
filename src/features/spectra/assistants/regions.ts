import { createHash, randomUUID } from "node:crypto";
import { documentChunks, documentFromMarkdown } from "@/features/spectra/ai/harness/authoring/document";
import { KEEP_MARKER } from "@/features/spectra/ai/harness/authoring/markdown";
import { applyPassageEdit, passageEditSchema, type PassageEdit } from "@/features/spectra/operations/passage-edit";

/*
 * A document as an outside assistant sees it: its blocks, each with the id
 * that stays with it and a base that changes when its words do. An edit names
 * both, so one written against words that have since changed is refused
 * instead of overwriting them.
 */

export type Region = { region: string; base: string; text: string; editable: boolean };

/** A longer drawing is named only: its code would crowd out the writing. */
const DRAWING_LIMIT = 8_000;

/** The code of the document's drawings by block, so an assistant can check the words against what is drawn. */
export function drawingSources(content: unknown) {
  return new Map(
    documentChunks(content).flatMap(({ id, node }) => {
      const code = node.type === "visual" ? String(node.attrs?.html ?? "") : "";
      return code && code.length <= DRAWING_LIMIT ? [[id, code] as const] : [];
    }),
  );
}

const baseOf = (markdown: string) => createHash("sha256").update(markdown).digest("hex").slice(0, 12);

/** A block kept as it is because of a picture says what the picture shows. */
function pictureIn(node: { content?: unknown }) {
  const picture = (Array.isArray(node.content) ? node.content : []).find((inline: { type?: string }) => inline.type === "image") as { attrs?: { alt?: unknown } } | undefined;
  return picture ? `[Picture: ${String(picture.attrs?.alt || "not described")}]` : "";
}

export function documentRegions(content: unknown): Region[] {
  return documentChunks(content).map(({ id, node, markdown }) => {
    const kept = KEEP_MARKER.test(markdown);
    const visual = node.type === "visual";
    return {
      region: id,
      base: baseOf(markdown),
      text: visual ? `[Diagram: ${String(node.attrs?.title ?? "untitled")}]` : kept ? pictureIn(node) : markdown,
      editable: !kept && !visual,
    };
  });
}

export type RegionEdit = { region: string; base: string; how: "replace" | "insert_after"; text: string };

export type RegionEditResult =
  | { ok: true; content: Record<string, unknown>; regions: string[]; passage: PassageEdit }
  | { ok: false; reason: "missing" | "changed" | "not_text"; current?: Region };

/**
 * What an edit wrote, as the saved document has it. A Word file gives new
 * blocks its own ids when it is saved, so those are known by their words.
 */
export function writtenRegions(before: unknown, sent: unknown, ids: readonly string[], after: unknown): Region[] {
  const now = documentRegions(after);
  const old = new Set(documentRegions(before).map(({ region }) => region));
  const found = documentRegions(sent)
    .filter(({ region }) => ids.includes(region))
    .map((wrote) => now.find(({ region }) => region === wrote.region) ?? now.find(({ region, text }) => !old.has(region) && text.trim() === wrote.text.trim()));
  return now.filter((region) => found.includes(region));
}

export function editRegion(content: unknown, edit: RegionEdit): RegionEditResult {
  const chunks = documentChunks(content);
  const index = chunks.findIndex((chunk) => chunk.id === edit.region);
  if (index < 0) return { ok: false, reason: "missing" };
  const current = documentRegions(content)[index]!;
  if (current.base !== edit.base) return { ok: false, reason: "changed", current };
  if (edit.how === "replace" && !current.editable) return { ok: false, reason: "not_text", current };
  const blocks = chunks.map((chunk) => chunk.markdown);
  if (edit.how === "replace") blocks[index] = edit.text.trim();
  else blocks.splice(index + 1, 0, edit.text.trim());
  const next = documentFromMarkdown(blocks.join("\n\n"), content);
  const before = new Map(chunks.map((chunk) => [chunk.id, chunk.markdown]));
  const regions = documentChunks(next)
    .filter((chunk) => before.get(chunk.id) !== chunk.markdown)
    .map((chunk) => chunk.id);
  const { node } = chunks[index]!;
  const written = ((next.tiptap as { content: unknown[] }).content).slice(edit.how === "replace" ? index : index + 1);
  const passage = passageEditSchema.parse({ block: edit.region, was: node, how: edit.how, blocks: written.slice(0, written.length - (chunks.length - index - 1)) });
  return { ok: true, content: next, regions, passage };
}

export type Picture = { src: string; assetId: string; mediaType: string; widthEmu: number; heightEmu: number; alt: string };

/** Whether a document still shows a picture. */
export const showsPicture = (content: unknown, assetId: string) => JSON.stringify(documentChunks(content).map(({ node }) => node)).includes(JSON.stringify(assetId));

/** A picture below a block, or at the end. An empty document's one blank line becomes the picture. */
export function placePicture(content: unknown, picture: Picture, { region, caption }: { region?: string; caption?: string }): RegionEditResult {
  const chunks = documentChunks(content);
  const index = region ? chunks.findIndex((chunk) => chunk.id === region) : chunks.length - 1;
  const at = chunks[index];
  if (!at) return { ok: false, reason: "missing" };
  const paragraph = (inline: object) => ({ type: "paragraph", attrs: { blockId: randomUUID() }, content: [inline] });
  const blocks = [paragraph({ type: "image", attrs: picture }), ...(caption ? [paragraph({ type: "text", text: caption })] : [])];
  const blank = chunks.length === 1 && at.node.type === "paragraph" && !at.node.content?.length;
  const passage = passageEditSchema.parse({ block: at.id, was: at.node, how: blank ? "replace" : "insert_after", blocks });
  return { ok: true, content: applyPassageEdit(content, passage), regions: blocks.map(({ attrs }) => attrs.blockId), passage };
}
