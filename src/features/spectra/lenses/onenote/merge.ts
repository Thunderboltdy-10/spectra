/**
 * Three-way merge of a OneNote board: what Spectra last wrote or read
 * (ancestor), the board now (ours) and the family OneNote has now (theirs).
 *
 * Objects pair by native key, strokes by their own key, so a stroke drawn in
 * OneNote joins the drawing it touches and a stroke erased there leaves the
 * drawing it was in. Things Spectra wrote come back from OneNote with new
 * ids: they are recognised by what they are (same text or same place for a
 * note, same shape and place for a stroke) and keep their Spectra node.
 *
 * Nobody is asked to choose: a note's words both sides changed keep both
 * edits (by line, then by word); otherwise a field both sides changed keeps
 * Spectra's value, which the next change set writes back to OneNote.
 */
import { boundsOf, inkContent, inkNodeFrame, inkScale, packInto, strokeToBoard, type InkPoints, type InkStroke } from "../../whiteboard/ink";
import { normalizeWhiteboardContent, whiteboardNodeText, type WhiteboardNode } from "../../whiteboard/model";
import { ONENOTE_SOURCE } from "./hash";
import type { OnenoteBoard } from "./board";
import { mergeText } from "./text-merge";

type Node = WhiteboardNode;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const native = (node: Node) => node.provenance?.source === ONENOTE_SOURCE && node.type !== "drawing" ? node.provenance.sourceId : undefined;
const nodeKey = (node: Node) => {
  const key = native(node);
  return key ? `n:${key}` : `i:${node.id}`;
};
const normalText = (value: string) => value.replace(/[*_~`\\#>|-]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
const TEXT_TYPES = new Set(["text", "note", "card", "shape", "embed", "table", "frame"]);

function byKey(nodes: Node[]) {
  return new Map(nodes.filter((node) => node.type !== "drawing").map((node) => [nodeKey(node), node]));
}

type MergeFields = Omit<Node, "id">;
const FIELDS: Array<keyof MergeFields> = ["type", "pageId", "layerId", "x", "y", "width", "height", "rotation", "zIndex", "content", "style", "parentId", "frameId", "semanticLabel", "locked", "hidden"];

function plain(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function mergeNode(ancestor: Node, ours: Node, theirs: Node): { node: Node; theirsApplied: boolean } {
  const node = { ...ours } as Record<string, unknown>;
  let theirsApplied = false;
  for (const field of FIELDS) {
    const a = ancestor[field], o = ours[field], t = theirs[field];
    if (same(t, a) || same(o, t)) continue;
    if (same(o, a)) {
      if (field === "content" && ours.type !== theirs.type) {
        // Theirs is an outline; ours may be a note or a card: take the words.
        node.content = { ...(typeof o === "object" && o ? o : {}), text: whiteboardNodeText(theirs) };
      } else if (field === "type" || field === "style" || field === "layerId") {
        continue; // How Spectra shows a native object stays Spectra's.
      } else if (field === "height" && ours.type !== theirs.type && typeof o === "number" && typeof t === "number") {
        // OneNote sizes an outline to its words. A note or card keeps its
        // box, growing only when OneNote's text no longer fits in it.
        if (t <= o) continue;
        node[field] = t;
      } else node[field] = t;
      theirsApplied = true;
    } else if (field === "content" && ours.type === theirs.type && plain(a) && plain(o) && plain(t)) {
      // Both sides changed the content: merge it key by key, so a picture
      // OneNote has just downloaded arrives even though Spectra touched the
      // words or the look of the same object. A clash on one key is Spectra's.
      const merged: Record<string, unknown> = { ...o };
      for (const key of new Set([...Object.keys(a), ...Object.keys(t)])) {
        if (same(t[key], a[key]) || same(o[key], t[key])) continue;
        if (!same(o[key], a[key])) {
          // Both sides changed the words: keep both edits where they don't clash.
          if (typeof a[key] === "string" && typeof o[key] === "string" && typeof t[key] === "string") {
            const text = mergeText(a[key], o[key], t[key]);
            if (text !== o[key]) {
              merged[key] = text;
              theirsApplied = true;
            }
          }
          continue;
        }
        if (t[key] === undefined) delete merged[key];
        else merged[key] = t[key];
        theirsApplied = true;
      }
      node.content = merged;
    }
  }
  // A picture's bytes are OneNote's alone (Spectra writes only where it sits),
  // so whether OneNote has downloaded it, and the words it read in it, are
  // always taken from OneNote.
  if (ours.type === "image" && theirs.type === "image" && plain(node.content) && plain(theirs.content)) {
    const picture = { ...node.content };
    for (const key of PICTURE_KEYS) {
      if (same(picture[key], theirs.content[key])) continue;
      if (theirs.content[key] === undefined) delete picture[key];
      else picture[key] = theirs.content[key];
      theirsApplied = true;
    }
    node.content = picture;
  }
  if (ours.type !== "image" && plain(node.content) && plain(theirs.content)) {
    const content = { ...node.content };
    for (const key of PRINTOUT_KEYS) {
      if (same(content[key], theirs.content[key])) continue;
      if (theirs.content[key] === undefined) delete content[key];
      else content[key] = theirs.content[key];
      theirsApplied = true;
    }
    node.content = content;
  }
  return { node: node as Node, theirsApplied };
}

const PICTURE_KEYS = ["nativeBlob", "nativeUnavailable", "printoutLines"] as const;
/** The words OneNote read in a printout, and where it sits in its note: OneNote's alone. */
const PRINTOUT_KEYS = ["printoutLines", "printoutFrame"] as const;

// ---- ink ----

type PlacedStroke = { key: string; stroke: InkStroke; nodeId: string; pageId: string; points: InkPoints };

function strokeKey(stroke: InkStroke) {
  return stroke.n ? `n:${stroke.n}` : `s:${stroke.id}`;
}

function placedStrokes(nodes: Node[]) {
  const out = new Map<string, PlacedStroke>();
  for (const node of nodes) {
    if (node.type !== "drawing") continue;
    const ink = inkContent(node.content);
    const scale = inkScale(node, ink.box);
    for (const stroke of ink.strokes) {
      const key = strokeKey(stroke);
      out.set(key, { key, stroke: { ...stroke, width: stroke.width * scale }, nodeId: node.id, pageId: node.pageId, points: strokeToBoard(node, ink.box, stroke) });
    }
  }
  return out;
}

/** The same stroke, wherever it is: same look and the same box to a point and a half. */
function strokeSignature(a: PlacedStroke, b: PlacedStroke) {
  if (a.pageId !== b.pageId || a.stroke.tool !== b.stroke.tool || a.stroke.color !== b.stroke.color) return false;
  const ba = boundsOf(a.points), bb = boundsOf(b.points);
  return Math.abs(ba.x - bb.x) < 2 && Math.abs(ba.y - bb.y) < 2 && Math.abs(ba.width - bb.width) < 2 && Math.abs(ba.height - bb.height) < 2;
}

function sameStroke(a: PlacedStroke, b: PlacedStroke) {
  const first = a.points, second = b.points;
  if (a.stroke.tool !== b.stroke.tool || a.stroke.color !== b.stroke.color ||
      Math.abs(a.stroke.width - b.stroke.width) > 0.05 || first.x.length !== second.x.length ||
      Boolean(first.pressure) !== Boolean(second.pressure)) return false;
  return first.x.every((x, index) =>
    Math.abs(x - second.x[index]!) <= 0.5 &&
    Math.abs(first.y[index]! - second.y[index]!) <= 0.5 &&
    Math.abs((first.pressure?.[index] ?? 0.5) - (second.pressure?.[index] ?? 0.5)) <= 0.01);
}

function repack(node: Node, strokes: PlacedStroke[]): Node | undefined {
  if (!strokes.length) return undefined;
  const frame = inkNodeFrame(strokes.map((entry) => ({ points: entry.points, width: entry.stroke.width })));
  return {
    ...node,
    ...frame,
    rotation: 0,
    content: packInto(frame, strokes.map(({ stroke, points }) => {
      const { p: _p, q: _q, ...rest } = stroke;
      return { ...rest, points };
    })),
  };
}

/** `owed`: OneNote still holds objects Spectra removed before OneNote had
 *  named them, so the board must write once more to remove them there too. */
export type BoardMerge = { content: OnenoteBoard; theirsChanged: string[]; owed: boolean };

export function mergeBoards(ancestorValue: unknown, oursValue: unknown, theirs: OnenoteBoard, readback = false): BoardMerge {
  let ancestor = normalizeWhiteboardContent(ancestorValue ?? theirs) as OnenoteBoard;
  let ours = normalizeWhiteboardContent(oursValue) as OnenoteBoard;
  const theirsChanged = new Set<string>();

  if (readback) {
    // An added page receives a native identity, just as an added outline does.
    // Match from the page name sent in the write, even if it was renamed again.
    const added = ancestor.pages.filter((page) => !/^pg_[a-f0-9]{16}$/.test(page.id));
    const nativeIds = new Set(ancestor.pages.map((page) => page.id));
    const newPages = theirs.pages.filter((page) => !nativeIds.has(page.id));
    const pageIds = new Map<string, string>();
    for (const page of added) {
      const matching = newPages.filter((candidate) => candidate.name === page.name);
      if (matching.length === 1 && added.filter((candidate) => candidate.name === page.name).length === 1)
        pageIds.set(page.id, matching[0]!.id);
    }
    if (pageIds.size) {
      const remap = (board: OnenoteBoard): OnenoteBoard => ({
        ...board,
        pages: board.pages.map((page) => ({ ...page, id: pageIds.get(page.id) ?? page.id })),
        layers: board.layers.map((layer) => ({ ...layer, pageId: pageIds.get(layer.pageId) ?? layer.pageId })),
        nodes: board.nodes.map((node) => ({ ...node, pageId: pageIds.get(node.pageId) ?? node.pageId })),
        viewport: { ...board.viewport, pageId: pageIds.get(board.viewport.pageId) ?? board.viewport.pageId },
      });
      ancestor = remap(ancestor);
      ours = remap(ours);
    }
  }

  // Pages: OneNote owns which native pages exist and their titles unless
  // Spectra renamed one; pages Spectra added stay.
  const ancestorPages = new Map(ancestor.pages.map((page) => [page.id, page]));
  const theirPages = new Map(theirs.pages.map((page) => [page.id, page]));
  const pages = [
    ...theirs.pages.flatMap((page) => {
      const mine = ours.pages.find((candidate) => candidate.id === page.id);
      const before = ancestorPages.get(page.id);
      if (!mine) return before ? [] : [page]; // Removed in Spectra, or new in OneNote.
      const renamedHere = before && mine.name !== before.name;
      return [{ ...mine, name: renamedHere ? mine.name : page.name, ...(page.level ? { level: page.level } : {}) }];
    }),
    ...ours.pages.filter((page) => !theirPages.has(page.id) && !ancestorPages.has(page.id)),
  ];
  const pageIds = new Set(pages.map((page) => page.id));

  // Objects.
  const A = byKey(ancestor.nodes), O = byKey(ours.nodes), T = byKey(theirs.nodes);
  const adopted = new Map<string, string>(); // ours key → theirs key
  const claimed = new Set<string>();
  // Spectra wrote it, then removed it before OneNote's copy was taken in:
  // that copy is the object Spectra removed, not something new from OneNote.
  const written = readback ? [...A.values()].filter((node) => !native(node)) : [];
  const sameObject = (candidate: Node, node: Node, text: string) => {
    if (candidate.pageId !== node.pageId) return false;
    const near = Math.abs(candidate.x - node.x) < 4 && Math.abs(candidate.y - node.y) < 4;
    if (node.type === "image") return candidate.type === "image" && near;
    return TEXT_TYPES.has(candidate.type) && (near || (text.length > 0 && normalText(whiteboardNodeText(candidate)) === text));
  };
  for (const [theirKey, node] of T) {
    if (A.has(theirKey) || O.has(theirKey)) continue;
    const text = normalText(whiteboardNodeText(node));
    const match = written.findIndex((candidate) => sameObject(candidate, node, text));
    if (match >= 0) {
      const [before] = written.splice(match, 1);
      adopted.set(nodeKey(before!), theirKey);
      claimed.add(theirKey);
    }
  }
  const oursKeys = new Set(ours.nodes.map(nodeKey));
  let owed = [...adopted.keys()].some((key) => !oursKeys.has(key));
  const nodes: Node[] = [];
  const seen = new Set<string>();
  for (const node of ours.nodes) {
    if (node.type === "drawing") continue;
    const key = nodeKey(node);
    seen.add(key);
    if (!pageIds.has(node.pageId)) continue;
    const adoptedKey = adopted.get(key);
    if (adoptedKey) {
      const source = T.get(adoptedKey)!;
      nodes.push({ ...node, provenance: { ...source.provenance } });
      seen.add(adoptedKey);
      continue;
    }
    const before = A.get(key), now = T.get(key);
    if (!native(node)) {
      nodes.push(node);
      continue;
    }
    if (!now) {
      // Gone from OneNote. Kept only if it was never there (not yet written).
      if (!before) nodes.push(node);
      else theirsChanged.add(node.id);
      continue;
    }
    if (!before) {
      nodes.push(node);
      continue;
    }
    const merged = mergeNode(before, node, now);
    if (merged.theirsApplied) theirsChanged.add(node.id);
    nodes.push(merged.node);
  }
  for (const [key, node] of T) {
    if (seen.has(key) || claimed.has(key) || A.has(key)) continue;
    if (!pageIds.has(node.pageId)) continue;
    nodes.push(node);
    theirsChanged.add(node.id);
  }

  // Ink, stroke by stroke.
  const SA = placedStrokes(ancestor.nodes), SO = placedStrokes(ours.nodes), ST = placedStrokes(theirs.nodes);
  const strokeAdopted = new Map<string, PlacedStroke>(); // ours key → theirs stroke
  const strokeClaimed = new Set<string>();
  const unnamed = readback ? [...SA.values()].filter((placed) => !placed.stroke.n) : [];
  for (const [key, placed] of ST) {
    if (SA.has(key) || SO.has(key)) continue;
    const index = unnamed.findIndex((candidate) => strokeSignature(candidate, placed));
    if (index >= 0) {
      strokeAdopted.set(unnamed[index]!.key, placed);
      strokeClaimed.add(key);
      unnamed.splice(index, 1);
    }
  }
  const keep = new Map<string, PlacedStroke[]>(); // node id → strokes
  const add = (nodeId: string, placed: PlacedStroke) => {
    const strokes = keep.get(nodeId);
    if (strokes) strokes.push(placed);
    else keep.set(nodeId, [placed]);
  };
  owed ||= [...strokeAdopted.keys()].some((key) => !SO.has(key));
  for (const [key, placed] of SO) {
    const adoptedStroke = strokeAdopted.get(key);
    if (adoptedStroke) {
      add(placed.nodeId, { ...placed, key: adoptedStroke.key, stroke: { ...placed.stroke, n: adoptedStroke.stroke.n } });
      continue;
    }
    const before = SA.get(key), now = ST.get(key);
    if (!placed.stroke.n) {
      add(placed.nodeId, placed);
      continue;
    }
    if (!now) {
      if (!before) add(placed.nodeId, placed);
      else theirsChanged.add(placed.nodeId);
      continue;
    }
    if (before && !sameStroke(now, before) && sameStroke(placed, before)) {
      add(placed.nodeId, { ...now, nodeId: placed.nodeId, stroke: { ...now.stroke, id: placed.stroke.id } });
      theirsChanged.add(placed.nodeId);
    } else add(placed.nodeId, placed);
  }
  const oursDrawings = new Map(ours.nodes.filter((node) => node.type === "drawing").map((node) => [node.id, node]));
  const theirDrawings = new Map(theirs.nodes.filter((node) => node.type === "drawing").map((node) => [node.id, node]));
  for (const [key, placed] of ST) {
    if (SO.has(key) || SA.has(key) || strokeClaimed.has(key)) continue;
    // New in OneNote: into the drawing OneNote's grouping puts it in, when
    // Spectra has that drawing; else a drawing of its own.
    add(placed.nodeId, placed);
    theirsChanged.add(placed.nodeId);
  }
  for (const [nodeId, strokes] of keep) {
    const base = oursDrawings.get(nodeId) ?? theirDrawings.get(nodeId);
    if (!base || !pageIds.has(base.pageId)) continue;
    const untouched = oursDrawings.has(nodeId) && strokes.every((placed) => SO.get(placed.key)?.nodeId === nodeId && SO.get(placed.key)?.stroke === placed.stroke) &&
      inkContent(oursDrawings.get(nodeId)!.content).strokes.length === strokes.length;
    const node = untouched ? oursDrawings.get(nodeId) : repack(base, strokes);
    if (node) nodes.push(node);
  }

  // Ours in their order, then what OneNote added in its order.
  const rank = new Map<string, number>();
  for (const node of [...ours.nodes, ...theirs.nodes]) if (!rank.has(node.id)) rank.set(node.id, rank.size);
  nodes.sort((a, b) => (rank.get(a.id) ?? rank.size) - (rank.get(b.id) ?? rank.size));

  const content = normalizeWhiteboardContent({
    ...ours,
    pages,
    layers: [
      ...ours.layers.filter((layer) => pageIds.has(layer.pageId)),
      ...theirs.layers.filter((layer) => pageIds.has(layer.pageId) && !ours.layers.some((mine) => mine.id === layer.id)),
    ],
    nodes,
    edges: ours.edges,
    zOrder: ours.zOrder,
    viewport: pageIds.has(ours.viewport.pageId) ? ours.viewport : { ...ours.viewport, pageId: pages[0]?.id ?? ours.viewport.pageId },
  }) as OnenoteBoard;
  return { content, theirsChanged: [...theirsChanged], owed };
}
