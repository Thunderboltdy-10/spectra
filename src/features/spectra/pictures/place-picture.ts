import { resizedImageAttrs } from "../editor/image-size";
import { documentBlocksFromJson, documentContentToProseMirrorJson, type DocumentJsonNode } from "../lenses/document-projection";
import { documentInsertIndex, slideNamed, type ReferencePlace } from "../operations/reference-content";
import { createPresentationObject, normalizePresentationContent, placeOnSlide } from "../presentation/model";
import { freePlace } from "../whiteboard/free-place";
import { createWhiteboardNode, normalizeWhiteboardContent } from "../whiteboard/model";

/*
 * A picture put into a document, a deck or a board, as the picture itself:
 * nothing around it says where it came from but the line under it, when it is
 * from the web. The bytes are already kept with the artifact.
 */

/** A picture as an artifact holds it. */
export type KeptPicture = {
  assetId: string;
  src: string;
  mediaType: string;
  sha256: string;
  name: string;
  /** Pixels. */
  width: number;
  height: number;
  /** Its size on a page, in Word's units. */
  widthEmu: number;
  heightEmu: number;
  /** Whose it is: the page it was found on. */
  credit?: { title: string; url: string };
};

export type PicturePlace = ReferencePlace & {
  /** Percent of the text's width in a document, a slide's units (1000 across), a board's units. */
  width?: number;
  /** Words flow beside it (documents). */
  beside?: "left" | "right";
  caption?: string;
  /** Board: the page, by name or number, and what it goes next to. */
  page?: string;
  near?: string;
};

export const TAKES_PICTURES: ReadonlySet<string> = new Set(["document", "presentation", "whiteboard"]);

type Ids = () => string;
const newId: Ids = () => crypto.randomUUID();
const CREDIT_HEIGHT = 26;

/** Under the picture: the caption, then where it is from. */
function underWords({ credit }: KeptPicture, caption: string | undefined) {
  const said = caption?.trim();
  return { said: said ? (credit && !/[.!?…]$/.test(said) ? `${said}.` : said) : "", credit };
}

const shapedTo = (picture: KeptPicture, width: number, tallest: number) => {
  const fit = Math.min(width / picture.width, tallest / picture.height);
  return { width: Math.round(picture.width * fit), height: Math.round(picture.height * fit) };
};

function inDocument(content: Record<string, unknown>, picture: KeptPicture, alt: string, place: PicturePlace, id: Ids) {
  const document = documentContentToProseMirrorJson(content);
  const blocks = [...(document.content ?? [])];
  const own = { src: picture.src, assetId: picture.assetId, mediaType: picture.mediaType, widthEmu: picture.widthEmu, heightEmu: picture.heightEmu, alt };
  const percent = place.width === undefined ? undefined : Math.min(100, Math.max(10, Math.round(place.width)));
  const wide = percent ?? (place.beside ? 45 : undefined);
  const attrs = { ...own, ...(wide ? resizedImageAttrs(own, wide) : {}), ...(place.beside ? { wrap: place.beside } : {}) };
  const paragraph = (inline: DocumentJsonNode[]): DocumentJsonNode => ({ type: "paragraph", attrs: { blockId: id() }, content: inline });
  const { said, credit } = underWords(picture, place.caption);
  const words: DocumentJsonNode[] = [
    ...(said ? [{ type: "text", text: credit ? `${said} ` : said }] : []),
    ...(credit ? [{ type: "text", text: "Picture: " }, { type: "text", text: credit.title, marks: [{ type: "link", attrs: { href: credit.url } }] }] : []),
  ];
  const made = [paragraph([{ type: "image", attrs }]), ...(words.length ? [paragraph(words)] : [])];
  const blank = blocks.length === 1 && blocks[0]!.type === "paragraph" && !blocks[0]!.content?.length;
  if (blank) blocks.splice(0, 1, ...made);
  else blocks.splice(documentInsertIndex(blocks, place), 0, ...made);
  // A passage named by its id is not repeated as one.
  const named = (which: string) => (blocks.some((block) => block.attrs?.blockId === which) ? "that passage" : `"${which}"`);
  const tiptap: DocumentJsonNode = { ...document, content: blocks };
  return { content: { ...content, tiptap, blocks: documentBlocksFromJson(tiptap) }, where: place.after ? `after ${named(place.after)}` : place.before ? `before ${named(place.before)}` : place.at === "start" ? "at the start" : "at the end" };
}

function onSlide(content: Record<string, unknown>, picture: KeptPicture, alt: string, place: PicturePlace, id: Ids) {
  const deck = structuredClone(normalizePresentationContent(content));
  const slide = place.slide ? slideNamed(deck.slides, place.slide) : deck.slides.at(-1);
  if (!slide) throw new Error("The presentation needs a slide first.");
  const tall = deck.settings?.aspectRatio === "4:3" ? 750 : 562.5;
  const { said, credit } = underWords(picture, place.caption);
  const under = said || credit ? CREDIT_HEIGHT : 0;
  const size = place.width === undefined ? shapedTo(picture, 480, 320) : shapedTo(picture, Math.min(1_000, Math.max(40, place.width)), tall);
  const object = {
    ...createPresentationObject("image", slide.objects.length + 1),
    id: id(),
    ...size,
    x: (1_000 - size.width) / 2,
    y: (tall - size.height) / 2,
    content: { assetId: picture.assetId, name: picture.name, mediaType: picture.mediaType, sha256: picture.sha256 },
    altText: alt,
    readingOrder: slide.objects.reduce((most, each) => Math.max(most, each.readingOrder ?? 0), -1) + 1,
  };
  if (place.x !== undefined && place.y !== undefined) {
    object.x = Math.min(Math.max(0, place.x), 1_000 - object.width);
    object.y = Math.min(Math.max(0, place.y), tall - object.height);
    slide.objects.push(object);
  } else {
    // Its line under it counts as part of it while room is looked for.
    object.height += under;
    placeOnSlide(slide, object, tall);
    const fit = object.width / size.width;
    object.height = Math.round(size.height * fit);
  }
  if (under) {
    const line = createPresentationObject("text", slide.objects.length + 1);
    const runs = [...(said ? [{ text: credit ? `${said} ` : said }] : []), ...(credit ? [{ text: "Picture: " }, { text: credit.title, hyperlink: credit.url }] : [])];
    slide.objects.push({
      ...line,
      id: id(),
      x: object.x,
      y: Math.min(object.y + object.height + 2, tall - CREDIT_HEIGHT),
      width: Math.max(160, object.width),
      height: CREDIT_HEIGHT,
      content: { text: runs.map(({ text }) => text).join(""), paragraphs: [{ runs }] },
      style: { ...line.style, fontSize: 12, fontWeight: 430 },
      readingOrder: object.readingOrder + 1,
    });
  }
  return { content: { ...content, ...deck }, where: `on slide ${deck.slides.indexOf(slide) + 1}, ${Math.round(object.width)}×${Math.round(object.height)} at ${Math.round(object.x)}, ${Math.round(object.y)}` };
}

const same = (a: string | undefined, b: string) => (a ?? "").trim().toLowerCase() === b.trim().toLowerCase();

function onBoard(content: Record<string, unknown>, picture: KeptPicture, alt: string, place: PicturePlace, id: Ids) {
  const board = normalizeWhiteboardContent(content);
  const wordsOf = (node: (typeof board.nodes)[number]) => {
    const own = node.content && typeof node.content === "object" ? (node.content as { text?: unknown; title?: unknown }) : {};
    return [own.title, own.text, node.semanticLabel].filter((value): value is string => typeof value === "string").join(" ").toLowerCase();
  };
  const near = place.near ? (board.nodes.find((node) => node.id === place.near) ?? board.nodes.find((node) => wordsOf(node).includes(place.near!.trim().toLowerCase()))) : undefined;
  if (place.near && !near) throw new Error(`Nothing on the board reads "${place.near}".`);
  const page = place.page ? (board.pages.find((each) => each.id === place.page || same(each.name, place.page!)) ?? board.pages[Number(place.page) - 1]) : undefined;
  if (place.page && !page) throw new Error(`No page "${place.page}". It has: ${board.pages.map((each, index) => `${index + 1} "${each.name}"`).join(", ")}.`);
  const pageId = near?.pageId ?? page?.id ?? board.viewport.pageId;
  const layer = board.layers.find((each) => each.pageId === pageId && each.visible && !each.locked);
  if (!layer) throw new Error("That page has no layer that can be changed.");
  const size = shapedTo(picture, Math.min(2_400, Math.max(40, place.width ?? 420)), 2_400);
  const { said, credit } = underWords(picture, place.caption);
  const under = said || credit ? 40 : 0;
  const taken = board.nodes.filter((node) => node.pageId === pageId && !node.hidden);
  const whole = { width: size.width, height: size.height + under };
  const middle = near
    ? { x: near.x + near.width + 24 + whole.width / 2, y: near.y + whole.height / 2 }
    : pageId === board.viewport.pageId && taken.length
      ? { x: Math.max(...taken.map((node) => node.x + node.width)) + 24 + whole.width / 2, y: Math.min(...taken.map((node) => node.y)) + whole.height / 2 }
      : { x: 80 + whole.width / 2, y: 80 + whole.height / 2 };
  const spot = place.x !== undefined && place.y !== undefined ? { x: place.x, y: place.y } : freePlace(taken, whole, middle);
  const node = { ...createWhiteboardNode("image", pageId, layer.id, Math.round(spot.x), Math.round(spot.y), board.nodes.length + 1), ...size, id: id(), content: { assetId: picture.assetId, name: alt.slice(0, 120) }, semanticLabel: alt.slice(0, 120) };
  const line = under
    ? [{
        ...createWhiteboardNode("text", pageId, layer.id, node.x, node.y + size.height + 6, board.nodes.length + 2),
        id: id(), width: Math.max(160, size.width), height: 34,
        content: { text: [said, credit ? `Picture: [${credit.title.replace(/[[\]]/g, "")}](${credit.url})` : ""].filter(Boolean).join(" ") },
        style: { color: "var(--text-secondary)", fontSize: 14 },
      }]
    : [];
  return {
    content: { ...content, ...board, nodes: [...board.nodes, node, ...line], zOrder: [...board.zOrder, node.id, ...line.map((each) => each.id)] },
    where: `on "${board.pages.find((each) => each.id === pageId)?.name ?? "the board"}", ${size.width}×${size.height} at ${node.x}, ${node.y}`,
  };
}

/** The artifact with the picture in it, and where that is in words. Throws a sentence when the place isn't there. */
export function placePicture(type: string, content: unknown, picture: KeptPicture, alt: string, place: PicturePlace = {}, id: Ids = newId): { content: Record<string, unknown>; where: string } {
  const current = content && typeof content === "object" && !Array.isArray(content) ? (content as Record<string, unknown>) : {};
  if (type === "document") return inDocument(current, picture, alt, place, id);
  if (type === "presentation") return onSlide(current, picture, alt, place, id);
  if (type === "whiteboard") return onBoard(current, picture, alt, place, id);
  throw new Error("Pictures go into documents, presentations and whiteboards.");
}
