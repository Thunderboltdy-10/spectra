/**
 * The change set that makes a OneNote family show a board.
 *
 * Only what differs is sent: an outline whose words or place changed (by
 * surgery, outline.ts), a picture moved, each stroke drawn, moved, restyled
 * or erased, pages added, removed or renamed. A stroke that only moved keeps
 * its ink and gets a new Position and Size, which OneNote maps the ink into
 * (spike run 4); OneNote refuses an InkDrawing without its Data, so the
 * original ink travels with it. Deletes name the object; the Bridge sends
 * pages to OneNote's recycle bin and never forces a write.
 *
 * A Spectra object that OneNote already holds from an earlier write (read
 * back but not yet merged) is recognised and updated, never written twice.
 */
import { boundsOf, inkContent, inkScale, strokeToBoard, type InkPoints } from "../../whiteboard/ink";
import { whiteboardNodeText, type WhiteboardNode } from "../../whiteboard/model";
import { notesLayerId, PX_PER_PT, type NativeStroke, type OnenoteBoard, type OpenedFamily, type OpenedPage } from "./board";
import { nativeKey, ONENOTE_SOURCE } from "./hash";
import { isPlainInk, matchInk, type InkShape } from "./ink-identity";
import { encodeIsf, HIMETRIC_PER_POINT } from "./isf";
import { linesMarkdown, normalizeOutlineMath, outlineLines, pageStyles, sameWordsBeforeRunStyles, writeOutline, type PageStyles } from "./outline";
import { blobOf, writeChangeSet, type ChangeStep, type FamilyPackage, type PageRef } from "./package";
import { child, el, elements, serializeXml, textOf, walk, type XmlElement } from "./xml";

export type ImageResolver = (node: WhiteboardNode) => Promise<{ bytes: Uint8Array; format: string } | undefined>;

export type BuiltChangeSet = {
  bytes: Uint8Array;
  steps: number;
  /** Board nodes the change set writes. */
  nodeIds: string[];
  summary: { pagesCreated: number; pagesDeleted: number; outlines: number; strokes: number; deletes: number; images: number };
};

const TEXT_TYPES = new Set(["text", "note", "card", "shape", "embed", "table"]);
const ROUND = (value: number) => (Math.round(value * 1000) / 1000).toString();
const pt = (px: number) => px / PX_PER_PT;
const native = (node: WhiteboardNode) => (node.provenance?.source === ONENOTE_SOURCE && node.type !== "drawing" ? node.provenance.sourceId : undefined);

async function sha256Hex(bytes: Uint8Array) {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** What a board node says, as outline Markdown. */
export function nodeMarkdown(node: WhiteboardNode) {
  const content = (node.content && typeof node.content === "object" ? node.content : {}) as Record<string, unknown>;
  if (node.type === "card") {
    const title = typeof content.title === "string" ? content.title.trim() : "";
    const body = typeof content.text === "string" ? content.text.trim() : "";
    return normalizeOutlineMath([title && `**${title}**`, body].filter(Boolean).join("\n"));
  }
  if (node.type === "table" && Array.isArray(content.rows)) {
    const rows = (content.rows as unknown[][]).map((row) => row.map((cell) => String(cell ?? "").replace(/\|/g, "\\|")));
    const width = Math.max(1, ...rows.map((row) => row.length));
    const line = (cells: string[]) => `| ${Array.from({ length: width }, (_, index) => cells[index] ?? " ").join(" | ")} |`;
    return rows.length ? [line(rows[0]!), line(Array.from({ length: width }, () => "---")), ...rows.slice(1).map(line)].join("\n") : "";
  }
  if (node.type === "embed") {
    const title = typeof content.title === "string" ? content.title : node.semanticLabel ?? "Linked work";
    const url = typeof content.url === "string" && /^https:/.test(content.url) ? content.url : "";
    return url ? `[${title}](${url})` : title;
  }
  return normalizeOutlineMath(whiteboardNodeText(node));
}

function near(a: number, b: number, tolerance = 0.5) {
  return Math.abs(a - b) <= tolerance;
}

/** The same stroke drawn at another place or size: every point where the other's falls, to a quarter pixel. */
function sameShape(a: InkPoints, b: InkPoints) {
  if (a.x.length !== b.x.length) return false;
  const ba = boundsOf(a), bb = boundsOf(b);
  const sx = bb.width > 0 ? ba.width / bb.width : 1, sy = bb.height > 0 ? ba.height / bb.height : 1;
  const tolerance = Math.max(0.25, 0.01 * Math.max(ba.width, ba.height));
  for (let index = 0; index < a.x.length; index += 1) {
    if (Math.abs(a.x[index]! - ba.x - (b.x[index]! - bb.x) * sx) > tolerance) return false;
    if (Math.abs(a.y[index]! - ba.y - (b.y[index]! - bb.y) * sy) > tolerance) return false;
  }
  return true;
}

function samePressure(a: InkPoints, b: InkPoints) {
  if (!a.pressure && !b.pressure) return true;
  if (!a.pressure || !b.pressure || a.pressure.length !== b.pressure.length) return false;
  const other = b.pressure;
  return a.pressure.every((value, index) => near(value, other[index]!, 0.01));
}

function inkElement(points: InkPoints, z: number | undefined, objectID: string | undefined, data: XmlElement) {
  const bounds = boundsOf(points);
  return el("one:InkDrawing", objectID ? { objectID } : {}, [
    el("one:Position", { x: ROUND(pt(bounds.x)), y: ROUND(pt(bounds.y)), ...(z === undefined ? {} : { z: String(z) }) }),
    el("one:Size", { width: ROUND(Math.max(0.1, pt(bounds.width))), height: ROUND(Math.max(0.1, pt(bounds.height))) }),
    data,
  ]);
}

function encodeStroke(points: InkPoints, stroke: { tool: string; color: string; width: number }) {
  const scale = HIMETRIC_PER_POINT / PX_PER_PT;
  return encodeIsf({
    x: points.x.map((value) => value * scale),
    y: points.y.map((value) => value * scale),
    ...(points.pressure ? { pressure: points.pressure } : {}),
    color: stroke.color,
    width: stroke.width * scale,
    highlighter: stroke.tool === "highlighter",
  });
}

type PageWork = {
  ref: PageRef;
  opened?: OpenedPage;
  create?: { key: string; after: PageRef; level: number };
  styles: PageStyles;
  children: XmlElement[];
  deletes: string[];
};

/** OneNote resolves style and checklist indexes against the update itself. */
function updateDefinitions({ children, opened, styles }: PageWork) {
  const quickStyles = new Set<string>();
  const tags = new Set<string>();
  for (const root of children) {
    walk(root, (element) => {
      if (element.attrs.quickStyleIndex !== undefined) quickStyles.add(element.attrs.quickStyleIndex);
      if (element.name === "one:Tag" && element.attrs.index !== undefined) tags.add(element.attrs.index);
    });
  }
  return (["one:TagDef", "one:QuickStyleDef"] as const).flatMap((name) => {
    const referenced = name === "one:TagDef" ? tags : quickStyles;
    if (!referenced.size) return [];
    const existing = opened ? elements(opened.page.xml, name) : [];
    const added = styles.added.filter((definition) => definition.name === name);
    return [...existing, ...added].filter((definition) => referenced.has(definition.attrs.index ?? ""));
  });
}

/** The paragraphs an outline had that its rewrite no longer holds, outermost first. */
export function droppedParagraphs(before: XmlElement, after: XmlElement): string[] {
  const kept = new Set<string>();
  walk(after, (element) => {
    if (element.name === "one:OE" && element.attrs.objectID) kept.add(element.attrs.objectID);
  });
  const dropped: string[] = [];
  const visit = (element: XmlElement, parentDropped: boolean) => {
    let gone = parentDropped;
    if (element.name === "one:OE" && element.attrs.objectID && !kept.has(element.attrs.objectID)) {
      // A dropped paragraph's dropped children go with it: one delete is enough.
      if (!parentDropped) dropped.push(element.attrs.objectID);
      gone = true;
    } else if (element.name === "one:OE") {
      gone = false;
    }
    for (const node of element.children) if (typeof node !== "string") visit(node, gone);
  };
  visit(before, false);
  return dropped;
}

export async function buildChangeSet(
  pkg: FamilyPackage,
  baseRevision: string,
  family: OpenedFamily,
  target: OnenoteBoard,
  options: { expectedDigest: string; ancestor?: OnenoteBoard; resolveImage?: ImageResolver },
): Promise<BuiltChangeSet | undefined> {
  if (family.readOnly) return undefined;
  const steps: ChangeStep[] = [];
  const xml = new Map<string, string>();
  const blobs = new Map<string, Uint8Array>();
  const nodeIds = new Set<string>();
  const summary = { pagesCreated: 0, pagesDeleted: 0, outlines: 0, strokes: 0, deletes: 0, images: 0 };
  const base = family.content;
  const baseNodes = new Map(base.nodes.map((node) => [node.id, node]));
  const baseByKey = new Map(base.nodes.filter((node) => native(node)).map((node) => [native(node)!, node]));
  const ancestorByKey = new Map(options.ancestor?.nodes.flatMap((node) => {
    const key = native(node);
    return key ? [[key, node] as const] : [];
  }));
  const blobFormats = new Map(pkg.manifest.blobs.map((blob) => [blob.sha256, blob.format]));
  const baseStrokes = new Set(base.nodes.filter((node) => node.type === "drawing").flatMap((node) => inkContent(node.content).strokes.flatMap((stroke) => (stroke.n ? [stroke.n] : []))));
  const openedByBoardId = new Map(family.pages.map((page) => [page.boardId, page]));
  const targetPageIds = new Set(target.pages.map((page) => page.id));
  let stepNumber = 0;
  const stepId = () => `s${String(++stepNumber).padStart(4, "0")}`;
  const blobRef = async (bytes: Uint8Array) => {
    const sha = await sha256Hex(bytes);
    blobs.set(sha, bytes);
    return el("one:Data", {}, [el("spectra:Blob", { sha256: sha, size: bytes.length })]);
  };
  // A rewritten outline keeps its paragraphs' pictures. The package holds
  // each where OneNote's callback was; OneNote reads a picture sent back
  // inside one:Data, with its bytes in the change set. Undefined when one is
  // not on this computer: the outline is then left as OneNote has it.
  const withBinaries = (element: XmlElement): XmlElement | undefined => {
    let missing = false;
    const visit = (node: XmlElement): XmlElement => ({
      ...node,
      children: node.children.map((item) => {
        if (typeof item === "string") return item;
        if (item.name !== "spectra:Blob") return visit(item);
        const sha = item.attrs.sha256;
        const bytes = sha ? pkg.blobs.get(sha) : undefined;
        if (!sha || !bytes) {
          missing = true;
          return item;
        }
        blobs.set(sha, bytes);
        return node.name === "one:Data" ? item : el("one:Data", {}, [item]);
      }),
    });
    const out = visit(element);
    return missing ? undefined : out;
  };
  const originalData = (element: XmlElement) => {
    const blob = blobOf(pkg, element);
    if (!blob) return undefined;
    blobs.set(blob.sha, blob.bytes);
    return el("one:Data", {}, [el("spectra:Blob", { sha256: blob.sha, size: blob.bytes.length })]);
  };

  // Pages, in board order.
  const work: PageWork[] = [];
  let previous: PageRef = 0;
  for (const page of target.pages) {
    const opened = openedByBoardId.get(page.id);
    if (opened) {
      const pageWork: PageWork = { ref: opened.page.index, opened, styles: pageStyles(opened.page.xml), children: [], deletes: [] };
      const title = child(opened.page.xml, "one:Title");
      const baseTitle = textOf(title ?? opened.page.xml).trim() || opened.page.title;
      const basePage = base.pages.find((candidate) => candidate.id === page.id);
      if (page.name.trim() && basePage && page.name !== basePage.name && page.name.trim() !== baseTitle) {
        const oe = title && child(title, "one:OE");
        pageWork.children.push(el("one:Title", title?.attrs ?? {}, [
          oe ? { ...oe, children: [...oe.children.filter((node) => typeof node !== "string" && node.name !== "one:T"), el("one:T", {}, [page.name.trim()])] } : el("one:OE", {}, [el("one:T", {}, [page.name.trim()])]),
        ]));
        nodeIds.add(`page:${page.id}`);
      }
      work.push(pageWork);
      previous = opened.page.index;
    } else {
      const key = page.id;
      summary.pagesCreated += 1;
      const pageWork: PageWork = {
        ref: key,
        create: { key, after: previous, level: Math.max(1, Math.min(3, page.level ?? 2)) },
        styles: pageStyles(el("one:Page")),
        children: [el("one:Title", {}, [el("one:OE", {}, [el("one:T", {}, [page.name.trim() || "Untitled page"])])])],
        deletes: [],
      };
      work.push(pageWork);
      previous = key;
    }
  }
  // Objects and ink, page by page.
  for (const [pageIndex, page] of target.pages.entries()) {
    const pageWork = work[pageIndex]!;
    const opened = pageWork.opened;
    const mine = notesLayerId(page.id);
    const nodes = target.nodes.filter((node) => node.pageId === page.id && node.layerId !== mine);
    let z = Math.max(0, ...(opened ? [...opened.objects.values()].map((element) => Number(child(element, "one:Position")?.attrs.z ?? 0)) : [0]));
    const claimed = new Set<string>();

    // Spectra objects OneNote already holds (written before, not yet merged).
    const unclaimedOutlines = opened
      ? [...opened.objects].filter(([key, element]) => element.name === "one:Outline" && !target.nodes.some((node) => native(node) === key))
      : [];
    const recognised = new Map<string, string>(); // node id → native key
    for (const node of nodes) {
      if (native(node) || !TEXT_TYPES.has(node.type)) continue;
      const text = nodeMarkdown(node).replace(/\s+/g, " ").trim();
      const match = unclaimedOutlines.find(([key, element]) => {
        if (claimed.has(key)) return false;
        const position = child(element, "one:Position");
        const close = near(Number(position?.attrs.x) * PX_PER_PT, node.x, 4) && near(Number(position?.attrs.y) * PX_PER_PT, node.y, 4);
        return close || linesMarkdown(outlineLines(element, pageWork.styles)).replace(/\s+/g, " ").trim() === text;
      });
      if (match) {
        recognised.set(node.id, match[0]);
        claimed.add(match[0]);
      }
    }

    for (const node of nodes) {
      if (node.type === "drawing" || node.type === "frame" || node.type === "group") continue;
      const key = native(node) ?? recognised.get(node.id);
      const element = key ? opened?.objects.get(key) : undefined;
      if (key && !element) continue; // Gone from OneNote; the merge decides.
      if (key) claimed.add(key);
      const placement = { x: pt(node.x), y: pt(node.y), width: pt(node.width), height: pt(node.height) };
      if (element?.name === "one:Outline") {
        const before = baseByKey.get(key!) ?? baseNodes.get(node.id);
        const markdown = nodeMarkdown(node);
        // OneNote lays out the outline height from its words and width. A
        // taller Spectra note preserves its box locally across readbacks.
        const moved = !before || !near(before.x, node.x) || !near(before.y, node.y) || !near(before.width, node.width);
        const beforeText = before ? nodeMarkdown(before) : undefined;
        const ancestor = ancestorByKey.get(key!);
        const ancestorText = ancestor ? nodeMarkdown(ancestor) : beforeText;
        const legacy = ancestorText !== undefined && beforeText !== undefined &&
          ancestorText !== beforeText && sameWordsBeforeRunStyles(ancestorText, beforeText);
        if (legacy && markdown === ancestorText && !moved) continue;
        // Carry omitted legacy formatting through a move. When the board had
        // the styles, removing even its last styled run is an explicit change.
        const text = legacy && markdown === ancestorText ? beforeText! : markdown;
        const changed = text !== beforeText;
        if (!moved && !changed && !recognised.has(node.id)) continue;
        const written = withBinaries(writeOutline(element, text, pageWork.styles, placement, !legacy));
        if (!written) continue;
        pageWork.children.push(written);
        // Removed lines are deleted by name too: OneNote may keep a paragraph
        // an update leaves out, and deleting one already gone is harmless.
        pageWork.deletes.push(...droppedParagraphs(element, written));
        summary.outlines += 1;
        nodeIds.add(node.id);
      } else if (element?.name === "one:Image") {
        const before = baseByKey.get(key!);
        if (before && near(before.x, node.x) && near(before.y, node.y) && near(before.width, node.width) && near(before.height, node.height)) continue;
        const data = originalData(element);
        if (!data) continue; // Not on this computer yet: OneNote keeps it where it is.
        pageWork.children.push(el("one:Image", { ...element.attrs }, [
          // No z: OneNote would send the picture to the back (see writeOutline).
          el("one:Position", { x: ROUND(placement.x), y: ROUND(placement.y) }),
          el("one:Size", { width: ROUND(placement.width), height: ROUND(placement.height), isSetByUser: "true" }),
          data,
        ]));
        summary.images += 1;
        nodeIds.add(node.id);
      } else if (!element && TEXT_TYPES.has(node.type)) {
        const markdown = nodeMarkdown(node);
        if (!markdown.trim()) continue;
        pageWork.children.push(writeOutline(undefined, markdown, pageWork.styles, { ...placement, z: ++z }));
        summary.outlines += 1;
        nodeIds.add(node.id);
      } else if (!element && node.type === "image") {
        const sha = (node.content as { nativeBlob?: unknown } | undefined)?.nativeBlob;
        const bytes = typeof sha === "string" ? pkg.blobs.get(sha) : undefined;
        const nativeFormat = typeof sha === "string" ? blobFormats.get(sha) : undefined;
        const image = bytes && nativeFormat ? { bytes, format: nativeFormat } : await options.resolveImage?.(node);
        if (!image) continue;
        const format = /^(?:image\/)?(png|jpe?g|gif|bmp|emf)$/.exec(image.format)?.[1]?.replace("jpeg", "jpg");
        if (!format) continue;
        pageWork.children.push(el("one:Image", { format }, [
          el("one:Position", { x: ROUND(placement.x), y: ROUND(placement.y), z: String(++z) }),
          el("one:Size", { width: ROUND(placement.width), height: ROUND(placement.height), isSetByUser: "true" }),
          await blobRef(image.bytes),
        ]));
        summary.images += 1;
        nodeIds.add(node.id);
      }
    }

    // Ink.
    const strokesNow = new Set<string>();
    // Strokes written before and read back, not yet merged: the same ones,
    // wherever either side has moved them since.
    const unclaimed = opened ? new Map(opened.strokes) : new Map<string, NativeStroke>();
    const unnamed: Array<InkShape & { at: string }> = [];
    for (const node of nodes) {
      if (node.type !== "drawing") continue;
      const ink = inkContent(node.content);
      for (const [index, stroke] of ink.strokes.entries()) {
        if (stroke.n) unclaimed.delete(stroke.n);
        else unnamed.push({ at: `${node.id} ${index}`, pageId: page.id, tool: stroke.tool, color: stroke.color.toLowerCase(), points: strokeToBoard(node, ink.box, stroke) });
      }
    }
    const recognisedInk = new Map([...matchInk(unnamed, [...unclaimed.values()].map((stroke) => ({ stroke, pageId: page.id, tool: stroke.tool, color: stroke.color.toLowerCase(), points: stroke.points })),
      (mine, distance) => distance < 2 || !isPlainInk(mine.points))].map(([mine, found]) => [mine.at, found.stroke]));
    for (const node of nodes) {
      if (node.type !== "drawing") continue;
      const ink = inkContent(node.content);
      const scale = inkScale(node, ink.box);
      for (const [index, packed] of ink.strokes.entries()) {
        const stroke = { ...packed, width: packed.width * scale };
        const points = strokeToBoard(node, ink.box, stroke);
        const nativeStroke = stroke.n ? opened?.strokes.get(stroke.n) : recognisedInk.get(`${node.id} ${index}`);
        if (stroke.n && !nativeStroke) continue; // Erased in OneNote meanwhile.
        if (nativeStroke) {
          strokesNow.add(nativeStroke.key);
          const before = boundsOf(nativeStroke.points), after = boundsOf(points);
          const sameLook = nativeStroke.tool === stroke.tool && nativeStroke.color === stroke.color && near(nativeStroke.width, stroke.width, 0.05) && samePressure(nativeStroke.points, points);
          const shape = sameShape(nativeStroke.points, points);
          const moved = !(near(before.x, after.x) && near(before.y, after.y) && near(before.width, after.width) && near(before.height, after.height));
          if (sameLook && shape && !moved) continue;
          const data = sameLook && shape ? originalData(nativeStroke.element) : await blobRef(encodeStroke(points, stroke));
          if (!data) continue;
          pageWork.children.push(inkElement(points, undefined, nativeStroke.element.attrs.objectID, data));
        } else {
          pageWork.children.push(inkElement(points, ++z, undefined, await blobRef(encodeStroke(points, stroke))));
        }
        summary.strokes += 1;
        nodeIds.add(node.id);
      }
    }

    // What the board no longer has. Only what the board showed can have been
    // removed there: ink Spectra could not read, or an object the base board
    // never held, stays in OneNote whatever the board says.
    if (opened) {
      const kept = new Set([...nodes.map((node) => native(node)).filter(Boolean) as string[], ...claimed]);
      for (const [key, element] of opened.objects) {
        if (element.name === "one:InkDrawing") {
          if (!strokesNow.has(key) && opened.strokes.has(key) && baseStrokes.has(key)) pageWork.deletes.push(element.attrs.objectID!);
          continue;
        }
        if (!["one:Outline", "one:Image", "one:InsertedFile", "one:MediaFile"].includes(element.name)) continue;
        if (!baseByKey.has(key)) continue;
        // A node on the notes layer still holds its object.
        if (kept.has(key) || target.nodes.some((node) => native(node) === key)) continue;
        pageWork.deletes.push(element.attrs.objectID!);
      }
    }
  }

  // Changing the hierarchy can advance the clock of an existing page.
  // Apply guarded content edits first, then populate each new page as it is created.
  for (const pageWork of [...work.filter((page) => !page.create), ...work.filter((page) => page.create)]) {
    if (pageWork.create) steps.push({ id: stepId(), kind: "create-page", ...pageWork.create });
    if (pageWork.children.length) {
      const entry = `steps/${String(steps.length + 1).padStart(4, "0")}.xml`;
      const page = el("one:Page", { ID: "$PAGE" }, [...updateDefinitions(pageWork), ...pageWork.children]);
      xml.set(entry, serializeXml(page));
      steps.push({ id: stepId(), kind: "update", page: pageWork.ref, entry });
    }
    for (const objectId of pageWork.deletes) {
      steps.push({ id: stepId(), kind: "delete", page: pageWork.ref, objectId });
      summary.deletes += 1;
    }
  }
  for (const opened of family.pages) {
    // The first page is the family itself: it is never removed from here.
    if (opened.page.index === 0 || targetPageIds.has(opened.boardId)) continue;
    steps.push({ id: stepId(), kind: "delete-page", page: opened.page.index });
    summary.pagesDeleted += 1;
  }
  if (!steps.length) return undefined;
  return {
    bytes: writeChangeSet({ baseRevision, expectedDigest: options.expectedDigest, steps, xml, blobs }),
    steps: steps.length,
    nodeIds: [...nodeIds],
    summary,
  };
}

/** Elements a page holds, for tests and checks. */
export function pageObjects(page: XmlElement) {
  return elements(page).filter((element) => element.attrs.objectID).map((element) => ({ name: element.name, key: nativeKey(element.attrs.objectID!) }));
}

