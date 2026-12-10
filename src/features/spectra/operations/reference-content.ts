import { documentBlocksFromJson, documentContentToProseMirrorJson, type DocumentJsonNode } from "../lenses/document-projection";
import { createWhiteboardNode, normalizeWhiteboardContent } from "../whiteboard/model";
import { normalizePresentationContent } from "../presentation/model";
import { stackedEmbedIds, withoutStacked } from "../editor/reference-stack";

export type OperationReference = Record<string, unknown> & {
  embedId: string;
  placementOperationId: string;
  containerRegionId: string;
};

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function hasPlacement(value: unknown, reference: OperationReference): boolean {
  if (Array.isArray(value)) return value.some((child) => hasPlacement(child, reference));
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  if (row.placementOperationId === reference.placementOperationId) {
    if (row.embedId !== reference.embedId || row.containerRegionId !== reference.containerRegionId)
      throw new Error("REFERENCE_PLACEMENT_CONFLICT");
    return true;
  }
  return Object.values(row).some((child) => hasPlacement(child, reference));
}

/**
 * Where in the host a reference goes. In a document: `after` a heading (the
 * end of its section) or a passage (right after the block that holds it),
 * `before` a heading or passage, or `at` the start or end.
 */
export type ReferencePlace = { after?: string; before?: string; at?: "start" | "end" };

const plainText = (value: string) => value.replace(/[*_~=`]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

/** The one top-level block whose text holds `passage`; headings count too. */
function blockHolding(blocks: readonly DocumentJsonNode[], passage: string) {
  const wanted = plainText(passage);
  if (!wanted) return null;
  const hits = blocks.flatMap((node, index) => (plainText(headingText(node)).includes(wanted) ? [index] : []));
  if (hits.length > 1) throw new Error(`"${passage}" appears in ${hits.length} places. Quote more of the passage.`);
  return hits[0] ?? null;
}

function hasHeading(blocks: readonly DocumentJsonNode[], heading: string) {
  const wanted = normalTitle(heading);
  return blocks.some((node) => node.type === "heading" && normalTitle(headingText(node)).includes(wanted));
}

/** The index a new block takes for `place`. */
export function documentInsertIndex(blocks: readonly DocumentJsonNode[], place: ReferencePlace) {
  if (place.at === "start") return 0;
  if (place.before) {
    const index = blockHolding(blocks, place.before);
    if (index === null) throw new Error(`Nothing in the document reads "${place.before}". Quote a heading or a few words of the passage.`);
    return index;
  }
  if (place.after) {
    if (hasHeading(blocks, place.after)) return sectionEnd(blocks, place.after);
    const index = blockHolding(blocks, place.after);
    if (index === null) return sectionEnd(blocks, place.after); // names the headings it has
    return index + 1;
  }
  return blocks.length;
}

const headingText = (node: DocumentJsonNode): string =>
  node.text ?? (node.content ?? []).map(headingText).join("");
const normalTitle = (value: string) => value.replace(/^#+\s*/, "").replace(/[*_~=`]/g, "").trim().toLowerCase();

/** The index just past the section under `heading`, before the next heading of its rank or above. */
function sectionEnd(blocks: readonly DocumentJsonNode[], heading: string) {
  const wanted = normalTitle(heading);
  const headings = blocks.flatMap((node, index) =>
    node.type === "heading" ? [{ index, level: Number(node.attrs?.level ?? 1), title: normalTitle(headingText(node)) }] : []);
  const exact = headings.filter((entry) => entry.title === wanted);
  const matches = exact.length ? exact : headings.filter((entry) => entry.title.includes(wanted));
  if (matches.length !== 1) {
    const titles = headings.map((entry) => `"${headingText(blocks[entry.index]!)}"`).join(", ") || "none";
    throw new Error(matches.length
      ? `"${heading}" matches ${matches.length} headings. Use the full heading text.`
      : `No heading matches "${heading}". Headings: ${titles}.`);
  }
  const start = matches[0]!;
  return headings.find((entry) => entry.index > start.index && entry.level <= start.level)?.index ?? blocks.length;
}

/** Rebase on the current model. Replay recognizes the journal operation, not
 * a label or source id (two intentional references to one source are valid). */
export function insertOperationReference(type: string, content: unknown, reference: OperationReference, place: ReferencePlace = {}) {
  if (hasPlacement(content, reference)) return content;
  const current = record(content);
  if (type === "document") {
    const document = documentContentToProseMirrorJson(current);
    const blocks = [...document.content ?? []];
    blocks.splice(documentInsertIndex(blocks, place), 0, {
      type: "spectraReference", attrs: { ...reference, blockId: reference.containerRegionId },
    });
    const tiptap: DocumentJsonNode = { ...document, content: blocks };
    // Keep the existing source bundle, native metadata and all rich inline
    // content; both canonical representations describe the same insertion.
    return { ...current, tiptap, blocks: documentBlocksFromJson(tiptap) };
  }
  if (type === "whiteboard") {
    const board = normalizeWhiteboardContent(content);
    const pageId = board.viewport.pageId;
    const layer = board.layers.find((candidate) => candidate.pageId === pageId && candidate.visible && !candidate.locked);
    if (!layer) throw new Error("Unlock a visible board layer before embedding another artifact.");
    const pageNodes = board.nodes.filter((node) => node.pageId === pageId);
    const x = pageNodes.length ? Math.max(...pageNodes.map((node) => node.x + node.width)) + 24 : board.viewport.x;
    const y = pageNodes.length ? Math.min(...pageNodes.map((node) => node.y)) : board.viewport.y;
    const node = { ...createWhiteboardNode("embed", pageId, layer.id, x, y, board.nodes.length + 1),
      id: reference.containerRegionId, content: reference };
    return { ...current, ...board, nodes: [...board.nodes, node], zOrder: [...board.zOrder, node.id] };
  }
  if (type === "presentation") {
    const deck = normalizePresentationContent(content);
    const slide = deck.slides.at(-1);
    if (!slide) throw new Error("A presentation needs a slide before adding linked artifact.");
    const canvasHeight = deck.settings?.aspectRatio === "4:3" ? 750 : 562.5;
    const width = 440;
    const height = 210;
    const gap = 18;
    const xs = [40, 520];
    const ys = [48, 276, 504].filter((candidate) => candidate + height <= canvasHeight);
    const fits = (x: number, y: number) =>
      slide.objects.every((object) =>
        x + width + gap <= object.x ||
        object.x + object.width + gap <= x ||
        y + height + gap <= object.y ||
        object.y + object.height + gap <= y,
      );
    const slot = ys.flatMap((y) => xs.map((x) => ({ x, y }))).find(({ x, y }) => fits(x, y));
    let host = deck;
    let targetSlide = slide;
    let position = slot;
    if (!position) {
      targetSlide = {
        id: `reference-slide:${reference.containerRegionId}`,
        title: "Linked artifact",
        objects: [],
        sourceRefs: [],
        accessibility: { label: "Linked artifact" },
      };
      position = { x: 280, y: Math.max(48, Math.round((canvasHeight - height) / 2)) };
      host = { ...deck, slides: [...deck.slides, targetSlide] };
    }
    const nextOrder = targetSlide.objects.reduce(
      (maximum, object) => Math.max(maximum, object.readingOrder ?? 0),
      -1,
    ) + 1;
    const label = typeof reference.label === "string" ? reference.label : "Linked artifact";
    const object = {
      id: reference.containerRegionId,
      type: "embed" as const,
      ...position,
      width,
      height,
      rotation: 0,
      content: {
        embedId: reference.embedId,
        placementOperationId: reference.placementOperationId,
        containerRegionId: reference.containerRegionId,
        label,
        sourceArtifactId: reference.sourceArtifactId,
        versionPolicy: reference.versionPolicy,
        ...(reference.versionPolicy === "pinned"
          ? { pinnedVersionId: reference.pinnedVersionId }
          : {}),
      },
      altText: `${label} · linked artifact`,
      readingOrder: nextOrder,
      sourceBinding: {
        artifactId: String(reference.sourceArtifactId),
        kind: "artifact" as const,
        live: reference.versionPolicy === "live",
      },
    };
    const updatedSlide = { ...targetSlide, objects: [...targetSlide.objects, object] };
    const slides = host.slides.map((candidate) => candidate.id === targetSlide.id ? updatedSlide : candidate);
    return { ...host, slides };
  }
  throw new Error("Artifacts can be embedded in documents, whiteboards, and presentations. Use one of those as the host.");
}

function withoutReference(node: DocumentJsonNode, embedId: string): { node: DocumentJsonNode; removed: number } {
  if (!node.content) return { node, removed: 0 };
  let removed = 0;
  const content: DocumentJsonNode[] = [];
  for (const child of node.content) {
    if (child.type === "spectraReference" && stackedEmbedIds(child.attrs ?? {}).includes(embedId)) {
      removed += 1;
      // Out of a stack, the card stays with the works still on it.
      const rest = withoutStacked(child.attrs ?? {}, embedId);
      if (rest) content.push({ ...child, attrs: rest });
      continue;
    }
    const next = withoutReference(child, embedId);
    removed += next.removed;
    content.push(next.node);
  }
  return { node: removed ? { ...node, content } : node, removed };
}

/** Take an embed's node out of its host, as the editors' own remove does:
 * the document's reference block, the board's embed node with its edges, the
 * deck's embed objects. `removed` is 0 when the node is already gone. */
export function removeOperationReference(type: string, content: unknown, embedId: string): { content: unknown; removed: number } {
  const current = record(content);
  if (type === "document") {
    const document = documentContentToProseMirrorJson(current);
    const next = withoutReference(document, embedId);
    if (!next.removed) return { content, removed: 0 };
    return { content: { ...current, tiptap: next.node, blocks: documentBlocksFromJson(next.node) }, removed: next.removed };
  }
  if (type === "whiteboard") {
    const board = normalizeWhiteboardContent(content);
    const ids = new Set(board.nodes.filter((node) => node.type === "embed" && record(node.content).embedId === embedId).map((node) => node.id));
    if (!ids.size) return { content, removed: 0 };
    return {
      content: {
        ...current,
        ...board,
        nodes: board.nodes.filter((node) => !ids.has(node.id)),
        edges: board.edges.filter((edge) => !ids.has(edge.from) && !ids.has(edge.to)),
        zOrder: board.zOrder.filter((id) => !ids.has(id)),
      },
      removed: ids.size,
    };
  }
  if (type === "presentation") {
    const deck = normalizePresentationContent(content);
    let removed = 0;
    const slides = deck.slides.map((slide) => {
      const objects = slide.objects.filter((object) => !(object.type === "embed" && record(object.content).embedId === embedId));
      removed += slide.objects.length - objects.length;
      return objects.length === slide.objects.length ? slide : { ...slide, objects };
    });
    return removed ? { content: { ...deck, slides }, removed } : { content, removed: 0 };
  }
  return { content, removed: 0 };
}
