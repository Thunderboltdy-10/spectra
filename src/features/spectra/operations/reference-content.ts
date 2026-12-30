import { documentBlocksFromJson, documentContentToProseMirrorJson, type DocumentJsonNode } from "../lenses/document-projection";
import { createWhiteboardNode, normalizeWhiteboardContent } from "../whiteboard/model";
import { applySingleTask, singleTaskView } from "../plan/model";
import { normalizePresentationContent } from "../presentation/model";
import { placedSize, slideEmbedObject, type PlacedReference } from "../presentation/embed-object";
import { EMBED_FIELDS, saysWords, TEXT_HOLDS_EMBEDS, textEmbedIds, withEmbedAt, withoutTextEmbed } from "../../../../shared/text-embeds";
import { stackedEmbedIds, withoutStacked } from "../editor/reference-stack";

/** Why an artifact can't hold an embed. */
export const NOT_A_HOST = "Artifacts can be embedded in documents, whiteboards, presentations, quizzes, flashcard decks and tasks. Use one of those as the host.";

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
 * `before` a heading or passage, or `at` the start or end. In slides: which
 * `slide`, by its number, title or id, and `x`, `y` on it; on a board `x`, `y`.
 * In a quiz or a deck: which `item`, by its number, words or id, and which
 * `field` of it, with `after`, `before` or `at` inside those words.
 */
export type ReferencePlace = { item?: string; field?: string; after?: string; before?: string; at?: "start" | "end"; slide?: string; x?: number; y?: number };

const plainText = (value: string) => value.replace(/[*_~=`]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

/** The one top-level block with this id, or whose text holds `passage`; headings count too. */
function blockHolding(blocks: readonly DocumentJsonNode[], passage: string) {
  const named = blocks.findIndex((node) => node.attrs?.blockId === passage);
  if (named >= 0) return named;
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

type Box = { x: number; y: number; width: number; height: number };

/** The type of what the reference shows, as it was written down when it was made. */
const typeOf = (reference: OperationReference) => {
  const type = record(reference.displayPreferences).sourceWorkType;
  return typeof type === "string" ? type : undefined;
};

/** A box kept on the slide, smaller when it is larger than that. */
function within(box: Box, tall: number): Box {
  const width = Math.min(box.width, 1_000);
  const height = Math.min(box.height, tall);
  return { width, height, x: Math.round(Math.min(Math.max(0, box.x), 1_000 - width)), y: Math.round(Math.min(Math.max(0, box.y), tall - height)) };
}

/** The first free place on a slide, under what is there: its own size first, then smaller. */
function openBox(objects: ReadonlyArray<Box & { hidden?: boolean }>, size: { width: number; height: number }, tall: number): Box | null {
  const gap = 18;
  const free = (box: Box) => objects.every((object) => object.hidden ||
    box.x + box.width + gap <= object.x || object.x + object.width + gap <= box.x ||
    box.y + box.height + gap <= object.y || object.y + object.height + gap <= box.y);
  for (const scale of [1, 0.85, 0.7]) {
    const width = Math.round(size.width * scale);
    const height = Math.round(size.height * scale);
    for (let y = 40; y + height <= tall - 24; y += 12)
      for (const x of [Math.round((1_000 - width) / 2), 40, 960 - width])
        if (x >= 0 && free({ x, y, width, height })) return { x, y, width, height };
  }
  return null;
}

/** The slide a number, a title or an id names. */
export function slideNamed<T extends { id: string; title: string }>(slides: readonly T[], wanted: string): T {
  const plain = plainText(wanted);
  const number = /^(?:slide\s*)?(\d+)$/.exec(plain)?.[1];
  const titled = slides.filter((slide) => plainText(slide.title) === plain);
  const found = slides.find((slide) => slide.id === wanted) ?? (number ? slides[Number(number) - 1] : undefined) ?? (titled.length === 1 ? titled[0] : undefined);
  if (!found)
    throw new Error(titled.length
      ? `${titled.length} slides are called "${wanted}". Use the slide's number.`
      : `No slide "${wanted}". It has: ${slides.slice(0, 40).map((slide, index) => `${index + 1} "${slide.title}"`).join(", ")}.`);
  return found;
}

const TEXT_ITEMS: Record<string, { list: string; noun: string }> = { quiz: { list: "questions", noun: "question" }, flashcard_deck: { list: "cards", noun: "card" } };
const says = (item: Record<string, unknown>, fields: readonly string[], words: string) => fields.filter((field) => typeof item[field] === "string" && saysWords(item[field], words));

/** The question or card a number, an id or its words name. */
function itemNamed(items: readonly Record<string, unknown>[], fields: readonly string[], noun: string, place: ReferencePlace): number {
  const wanted = place.item?.trim();
  if (wanted) {
    const id = items.findIndex((item) => item.id === wanted);
    if (id >= 0) return id;
    const number = /^(?:(?:question|card)\s*)?(\d+)$/i.exec(wanted)?.[1];
    if (number && items[Number(number) - 1]) return Number(number) - 1;
    if (number) throw new Error(`There is no ${noun} ${number}; there are ${items.length}.`);
  }
  const words = wanted || place.after || place.before;
  if (!words) {
    if (items.length === 1) return 0;
    throw new Error(`Say which ${noun} it goes in with item, its number from 1 to ${items.length}.`);
  }
  const hits = items.flatMap((item, index) => (says(item, fields, words).length ? [index] : []));
  if (hits.length === 1) return hits[0]!;
  throw new Error(hits.length ? `"${words}" is in ${hits.length} ${noun}s. Give the ${noun}'s number as item.` : `No ${noun} says "${words}". Give the ${noun}'s number as item, from 1 to ${items.length}.`);
}

/** A question, a card or a task holds an embed in its words. */
function insertIntoText(type: string, content: Record<string, unknown>, reference: OperationReference, place: ReferencePlace) {
  if (textEmbedIds(content).includes(reference.embedId)) return content;
  const fields = EMBED_FIELDS[type]!;
  if (place.field && !fields.includes(place.field)) throw new Error(`field is one of ${fields.join(", ")}.`);
  const embed = {
    embedId: reference.embedId,
    ...(typeof reference.sourceArtifactId === "string" ? { workId: reference.sourceArtifactId } : {}),
    ...(typeof reference.containerId === "string" ? { hostId: reference.containerId } : {}),
  };
  const placed = (holder: Record<string, unknown>) => {
    const gaps = type === "flashcard_deck" && holder.variant === "cloze";
    if (gaps && place.field && place.field !== "explanation") throw new Error("A fill-in-the-gap card is plain words. Put the embed in its explanation.");
    const beside = place.after ?? place.before;
    const field = place.field ?? (gaps ? "explanation" : (beside && says(holder, fields, beside)[0]) || fields[0]!);
    return { ...holder, [field]: withEmbedAt(typeof holder[field] === "string" ? holder[field] : "", embed, place) };
  };
  const kind = TEXT_ITEMS[type];
  if (!kind) {
    // Read and written as the task's page does. A school task's words are the school's, so it stands in the person's own notes.
    const task = singleTaskView(content);
    if (record(task.source).provider !== "managebac") return applySingleTask(content, placed(task));
    const own = record(task.personalOverlay);
    return applySingleTask(content, { ...task, personalOverlay: { ...own, note: withEmbedAt(typeof own.note === "string" ? own.note : "", embed, place) } });
  }
  const items = Array.isArray(content[kind.list]) ? (content[kind.list] as unknown[]).map(record) : [];
  if (!items.length) throw new Error(`Add a ${kind.noun} first: an embed stands in its words.`);
  const at = itemNamed(items, fields, kind.noun, place);
  return { ...content, [kind.list]: items.map((item, index) => (index === at ? placed(item) : item)) };
}

/** Where each embed stands in a quiz, a deck or a task, as its page shows it: "card 2, front". */
export function textEmbedPlaces(type: string, content: unknown): Map<string, string> {
  const places = new Map<string, string>();
  const look = (words: unknown, place: string) => { for (const id of textEmbedIds(words)) if (!places.has(id)) places.set(id, place); };
  const kind = TEXT_ITEMS[type];
  if (kind) {
    const items = record(content)[kind.list];
    (Array.isArray(items) ? items : []).map(record).forEach((item, index) => {
      for (const field of EMBED_FIELDS[type]!) look(item[field], `${kind.noun} ${index + 1}, ${field === "prompt" ? "its question" : field}`);
    });
  } else if (TEXT_HOLDS_EMBEDS.has(type)) {
    const task = singleTaskView(content);
    look(task.description, "its description");
    look(record(task.personalOverlay).note, "the user's own notes on it");
  }
  return places;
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
    const size = placedSize(typeOf(reference), reference.displayPreferences);
    const spot = place.x !== undefined && place.y !== undefined
      ? { x: place.x, y: place.y }
      : {
          x: pageNodes.length ? Math.max(...pageNodes.map((node) => node.x + node.width)) + 24 : board.viewport.x,
          y: pageNodes.length ? Math.min(...pageNodes.map((node) => node.y)) : board.viewport.y,
        };
    const node = { ...createWhiteboardNode("embed", pageId, layer.id, spot.x, spot.y, board.nodes.length + 1), ...size,
      id: reference.containerRegionId, content: reference };
    return { ...current, ...board, nodes: [...board.nodes, node], zOrder: [...board.zOrder, node.id] };
  }
  if (type === "presentation") {
    const deck = normalizePresentationContent(content);
    const label = typeof reference.label === "string" && reference.label.trim() ? reference.label : undefined;
    const tall = deck.settings?.aspectRatio === "4:3" ? 750 : 562.5;
    const size = placedSize(typeOf(reference), reference.displayPreferences);
    const asked = place.slide ? slideNamed(deck.slides, place.slide) : deck.slides.at(-1);
    if (!asked) throw new Error("A presentation needs a slide before an artifact can be embedded in it.");
    const box = place.x !== undefined && place.y !== undefined ? within({ x: place.x, y: place.y, ...size }, tall) : openBox(asked.objects, size, tall);
    if (!box && place.slide)
      throw new Error(`"${asked.title || "That slide"}" has no room left for it. Give x and y, a smaller width, or move something on it first.`);
    const target = box ? asked : {
      id: `reference-slide:${reference.containerRegionId}`,
      title: label ?? `Slide ${deck.slides.length + 1}`,
      objects: [],
      sourceRefs: [],
      accessibility: { label: label ?? `Slide ${deck.slides.length + 1}` },
    };
    const at = box ?? within({ x: (1_000 - size.width) / 2, y: (tall - size.height) / 2, ...size }, tall);
    const order = target.objects.reduce((most, object) => Math.max(most, object.readingOrder ?? 0), -1) + 1;
    const placed = { ...target, objects: [...target.objects, slideEmbedObject(reference as PlacedReference, label, at, order)] };
    return { ...deck, slides: box ? deck.slides.map((slide) => (slide.id === target.id ? placed : slide)) : [...deck.slides, placed] };
  }
  if (TEXT_HOLDS_EMBEDS.has(type)) return insertIntoText(type, current, reference, place);
  throw new Error(NOT_A_HOST);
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
  if (TEXT_HOLDS_EMBEDS.has(type)) {
    const next = withoutTextEmbed(content, embedId);
    return { content: next, removed: next === content ? 0 : 1 };
  }
  return { content, removed: 0 };
}
