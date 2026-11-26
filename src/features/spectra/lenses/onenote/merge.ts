/**
 * Three-way merge of a OneNote board: what Spectra last wrote or read
 * (ancestor), the board now (ours) and the family OneNote has now (theirs).
 *
 * Objects pair by native key, strokes by their own key, so a stroke drawn in
 * OneNote joins the drawing it touches and a stroke erased there leaves the
 * drawing it was in. Things Spectra wrote come back from OneNote with new
 * ids, and OneNote can give its own things new ones: they are recognised by
 * what they are (a note by its words or place, a stroke by its shape, wherever
 * either side has moved it to) and keep their Spectra node. An object both
 * sides hold is never added a second time.
 *
 * Only what a side changed since the base counts as its edit, so a stale copy
 * never undoes the other side's work. Nobody is asked to choose: a note's
 * words both sides changed keep both edits; where both moved or resized the
 * same thing, the later one stands; words written in a note the other side
 * deleted bring the note back.
 */
import { boundsOf, inkContent, inkNodeFrame, inkScale, packInto, strokeToBoard, type InkPoints, type InkStroke } from "../../whiteboard/ink";
import { normalizeWhiteboardContent, whiteboardNodeText, type WhiteboardNode } from "../../whiteboard/model";
import { ONENOTE_SOURCE } from "./hash";
import type { OnenoteBoard } from "./board";
import { isPlainInk, matchInk, type InkShape } from "./ink-identity";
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

/** Where a thing is and how big: both sides moving it leaves one place, the later one. */
const PLACE = new Set<keyof MergeFields>(["pageId", "x", "y", "width", "height"]);

function plain(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function mergeNode(ancestor: Node, ours: Node, theirs: Node, theirsLater: () => boolean): { node: Node; theirsApplied: boolean } {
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
    } else if (PLACE.has(field) && ours.type === theirs.type && theirsLater()) {
      node[field] = t;
      theirsApplied = true;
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

/**
 * An object Spectra wrote, as OneNote has it now that it has a name there:
 * Spectra's own, with the move or the words it was given in OneNote.
 */
function adoptNode(ancestor: Node, ours: Node, theirs: Node, theirsLater: () => boolean): { node: Node; theirsApplied: boolean } {
  let node = ours;
  let theirsApplied = false;
  const away = (a: Node, b: Node) => a.pageId !== b.pageId || Math.abs(a.x - b.x) >= 4 || Math.abs(a.y - b.y) >= 4;
  if (away(theirs, ancestor) && away(theirs, ours) && (!away(ours, ancestor) || theirsLater())) {
    node = { ...node, pageId: theirs.pageId, x: theirs.x, y: theirs.y };
    theirsApplied = true;
  }
  const was = whiteboardNodeText(ancestor), is = whiteboardNodeText(theirs);
  if (normalText(is) !== normalText(was) && plain(ours.content) && typeof ours.content.text === "string" && ours.type !== "card") {
    const text = mergeText(was, ours.content.text, is);
    if (text !== ours.content.text) {
      node = { ...node, content: { ...ours.content, text } };
      theirsApplied = true;
    }
  }
  return { node, theirsApplied };
}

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

/** In the same place, as far as a round trip through OneNote keeps it. */
function inPlace(a: PlacedStroke, b: PlacedStroke) {
  const ba = boundsOf(a.points), bb = boundsOf(b.points);
  return a.pageId === b.pageId && Math.abs(ba.x - bb.x) < 2 && Math.abs(ba.y - bb.y) < 2 && Math.abs(ba.width - bb.width) < 2 && Math.abs(ba.height - bb.height) < 2;
}

const shapeOf = (placed: PlacedStroke): InkShape => ({ pageId: placed.pageId, tool: placed.stroke.tool, color: placed.stroke.color.toLowerCase(), points: placed.points });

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
 *  named them, so the board must write once more to remove them there too.
 *  `clashes`: things both sides moved, where `later` decides. */
export type BoardMerge = { content: OnenoteBoard; theirsChanged: string[]; owed: boolean; clashes: number };

export type MergeOptions = {
  /** Which side touched an object last, when both did: by Spectra node and native key. */
  later?: (nodeId: string, nativeKey: string) => "ours" | "theirs";
  /** Handwriting OneNote keeps inside its notes, where the board shows no strokes. */
  textInk?: readonly InkShape[];
};

/** How alike two notes' words are, 0 to 1. */
function alike(a: string, b: string) {
  const one = a.split(" ").filter(Boolean), other = b.split(" ").filter(Boolean);
  if (Math.min(one.length, other.length) < 3) return 0;
  const left = new Map<string, number>();
  for (const word of one) left.set(word, (left.get(word) ?? 0) + 1);
  let shared = 0;
  for (const word of other) {
    const count = left.get(word) ?? 0;
    if (count) {
      shared += 1;
      left.set(word, count - 1);
    }
  }
  return (2 * shared) / (one.length + other.length);
}

export function mergeBoards(ancestorValue: unknown, oursValue: unknown, theirs: OnenoteBoard, readback = false, options: MergeOptions = {}): BoardMerge {
  let clashes = 0;
  const theirsLater = (nodeId: string, key: string) => {
    clashes += 1;
    return options.later?.(nodeId, key) === "theirs";
  };
  // With no base, nothing counts as removed by either side.
  let ancestor = ancestorValue == null ? { ...theirs, pages: [], layers: [], nodes: [] } : normalizeWhiteboardContent(ancestorValue) as OnenoteBoard;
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

  // Objects. First, which of OneNote's unknown ones are things already here:
  // written from Spectra and not yet named, or given a new name by OneNote.
  const A = byKey(ancestor.nodes), O = byKey(ours.nodes), T = byKey(theirs.nodes);
  const adopted = new Set<string>(); // native keys Spectra's objects have just been given
  let owed = false;
  const lostKeys = new Set([...A.keys(), ...O.keys()].filter((key) => !T.has(key)));
  const fresh = [...T].filter(([key]) => !A.has(key) && !O.has(key));
  if (fresh.length && lostKeys.size) {
    const options: Array<{ mine: string; theirs: string; score: number }> = [];
    for (const mine of lostKeys) {
      const written = A.get(mine);
      const node = written ?? O.get(mine)!;
      if (node.locked && native(node)) continue;
      const text = normalText(whiteboardNodeText(node));
      for (const [key, candidate] of fresh) {
        if (candidate.pageId !== node.pageId) continue;
        const away = Math.hypot(candidate.x - node.x, candidate.y - node.y);
        const near = Math.abs(candidate.x - node.x) < 4 && Math.abs(candidate.y - node.y) < 4;
        if (node.type === "image" || candidate.type === "image") {
          if (node.type !== candidate.type) continue;
          const blob = (value: Node) => (plain(value.content) ? value.content.nativeBlob : undefined);
          const samePicture = blob(node) !== undefined && blob(node) === blob(candidate);
          const sameSize = Math.abs(candidate.width - node.width) < 2 && Math.abs(candidate.height - node.height) < 2;
          if (samePicture || (near && (written || sameSize))) options.push({ mine, theirs: key, score: (samePicture ? 0 : 1e5) + away });
          continue;
        }
        if (!TEXT_TYPES.has(node.type) || !TEXT_TYPES.has(candidate.type)) continue;
        const words = normalText(whiteboardNodeText(candidate));
        if (text && words === text) options.push({ mine, theirs: key, score: away });
        // Never seen in OneNote before: only the very same words are the same note.
        else if (written && near) options.push({ mine, theirs: key, score: 1e5 + away });
        else if (written && alike(words, text) >= 0.6) options.push({ mine, theirs: key, score: 2e5 + away });
      }
    }
    options.sort((a, b) => a.score - b.score);
    const taken = new Set<string>();
    const renamed = new Map<string, string>(); // key here → native key
    for (const option of options) {
      if (renamed.has(option.mine) || taken.has(option.theirs)) continue;
      renamed.set(option.mine, option.theirs);
      taken.add(option.theirs);
    }
    if (renamed.size) {
      const rename = (node: Node): Node => {
        const key = node.type === "drawing" ? undefined : renamed.get(nodeKey(node));
        return key ? { ...node, provenance: { ...T.get(key)!.provenance } } as Node : node;
      };
      for (const [mine, key] of renamed) {
        if (mine.startsWith("i:")) adopted.add(key);
        if (!O.has(mine)) owed = true;
      }
      ancestor = { ...ancestor, nodes: ancestor.nodes.map(rename) };
      ours = { ...ours, nodes: ours.nodes.map(rename) };
      for (const [map, board] of [[A, ancestor], [O, ours]] as const) {
        map.clear();
        for (const [key, node] of byKey(board.nodes)) map.set(key, node);
      }
    }
  }
  const nodes: Node[] = [];
  const seen = new Set<string>();
  for (const node of ours.nodes) {
    if (node.type === "drawing") continue;
    const key = nodeKey(node);
    seen.add(key);
    if (!pageIds.has(node.pageId)) continue;
    const before = A.get(key), now = T.get(key);
    const nativeId = native(node);
    if (!nativeId) {
      nodes.push(node);
      continue;
    }
    if (!now) {
      // Gone from OneNote. Kept if it was never there (not yet written), or
      // if its words were changed here meanwhile: then it goes back as new.
      if (!before) nodes.push(node);
      else if (!node.locked && normalText(whiteboardNodeText(node)) && normalText(whiteboardNodeText(node)) !== normalText(whiteboardNodeText(before))) {
        const { provenance: _gone, ...rest } = node;
        nodes.push(rest as Node);
      } else theirsChanged.add(node.id);
      continue;
    }
    if (adopted.has(key)) {
      // OneNote lays text out its own way, so only a real move or new words count as its edit.
      const merged = before ? adoptNode(before, node, now, () => theirsLater(node.id, nativeId)) : { node, theirsApplied: false };
      if (merged.theirsApplied) theirsChanged.add(node.id);
      nodes.push(merged.node);
      continue;
    }
    // With no base to tell who changed it, OneNote's is taken unless Spectra's is known to be later.
    const base = before ?? (options.later?.(node.id, nativeId) === "ours" ? now : node);
    const merged = mergeNode(base, node, now, () => theirsLater(node.id, nativeId));
    if (merged.theirsApplied) theirsChanged.add(node.id);
    nodes.push(merged.node);
  }
  for (const [key, node] of T) {
    if (seen.has(key) || !pageIds.has(node.pageId)) continue;
    const before = A.get(key);
    // Removed in Spectra, unless new words were written in it in OneNote meanwhile.
    if (before && (adopted.has(key) || !TEXT_TYPES.has(node.type) || normalText(whiteboardNodeText(node)) === normalText(whiteboardNodeText(before)))) continue;
    nodes.push(node);
    theirsChanged.add(node.id);
  }

  // Ink, stroke by stroke.
  const SA = placedStrokes(ancestor.nodes), SO = placedStrokes(ours.nodes), ST = placedStrokes(theirs.nodes);
  const named = new Set<string>(); // strokes given their native key just now
  const renamed = new Set<string>(); // those, and strokes whose key changed
  const unknown = [...ST.values()].filter((placed) => !SA.has(placed.key) && !SO.has(placed.key));
  const missing = [...new Set([...SA.keys(), ...SO.keys()])].filter((key) => !ST.has(key))
    .map((key) => ({ key, written: SA.has(key), ...shapeOf(SA.get(key) ?? SO.get(key)!) }));
  if (missing.length) {
    const matched = matchInk(missing, unknown.map((placed) => ({ placed, ...shapeOf(placed) })),
      // A dot or a line Spectra is not known to have written has to be in the very same place.
      (mine, distance) => mine.written || distance < 2 || !isPlainInk(mine.points));
    for (const [mine, { placed }] of matched) {
      if (mine.key.startsWith("s:")) named.add(placed.key);
      if (!SO.has(mine.key)) owed = true;
      for (const map of [SA, SO]) {
        const stroke = map.get(mine.key);
        if (!stroke) continue;
        map.delete(mine.key);
        map.set(placed.key, { ...stroke, key: placed.key, stroke: { ...stroke.stroke, n: placed.stroke.n } });
        renamed.add(placed.key);
      }
    }
    // Handwriting OneNote has taken into one of its notes is there already.
    const inText = matchInk(missing.filter((mine) => !matched.has(mine) && mine.key.startsWith("s:") && !isPlainInk(mine.points)), options.textInk ?? []);
    for (const mine of inText.keys()) {
      const stroke = SO.get(mine.key);
      if (stroke) theirsChanged.add(stroke.nodeId);
      SA.delete(mine.key);
      SO.delete(mine.key);
    }
  }
  const keep = new Map<string, PlacedStroke[]>(); // node id → strokes
  const add = (nodeId: string, placed: PlacedStroke) => {
    const strokes = keep.get(nodeId);
    if (strokes) strokes.push(placed);
    else keep.set(nodeId, [placed]);
  };
  const moved = new Map<string, { stays: number; went: Array<{ placed: PlacedStroke; theirNode: string }> }>(); // by Spectra drawing
  for (const [key, placed] of SO) {
    const drawing = moved.get(placed.nodeId) ?? { stays: 0, went: [] };
    moved.set(placed.nodeId, drawing);
    const stay = () => {
      drawing.stays += 1;
      add(placed.nodeId, placed);
    };
    const before = SA.get(key), now = ST.get(key);
    if (!placed.stroke.n) {
      stay();
      continue;
    }
    if (!now) {
      if (!before) stay();
      else theirsChanged.add(placed.nodeId);
      continue;
    }
    const still = (a: PlacedStroke, b: PlacedStroke) => (named.has(key) ? inPlace(a, b) : sameStroke(a, b));
    const theirsWins = before
      ? !still(now, before) && (still(placed, before) || (!still(now, placed) && theirsLater(placed.nodeId, placed.stroke.n)))
      // No base to tell who moved it: OneNote's, unless Spectra's is known to be later.
      : !still(now, placed) && options.later?.(placed.nodeId, placed.stroke.n) !== "ours";
    if (theirsWins) {
      drawing.went.push({ placed: { ...now, nodeId: placed.nodeId, stroke: { ...now.stroke, id: placed.stroke.id } }, theirNode: now.nodeId });
      theirsChanged.add(placed.nodeId);
    } else stay();
  }
  for (const [nodeId, { stays, went }] of moved) {
    for (const { placed, theirNode } of went) {
      const from = SO.get(placed.key)!;
      const a = boundsOf(from.points), b = boundsOf(placed.points);
      // Part of a drawing taken somewhere else is a drawing of its own there.
      const leaves = stays > 0 && Math.hypot(a.x - b.x, a.y - b.y) > 48;
      add(leaves ? theirNode : nodeId, placed);
    }
  }
  const oursDrawings = new Map(ours.nodes.filter((node) => node.type === "drawing").map((node) => [node.id, node]));
  const theirDrawings = new Map(theirs.nodes.filter((node) => node.type === "drawing").map((node) => [node.id, node]));
  for (const [key, placed] of ST) {
    if (SO.has(key) || SA.has(key)) continue;
    // New in OneNote: into the drawing OneNote's grouping puts it in, when
    // Spectra has that drawing; else a drawing of its own.
    add(placed.nodeId, placed);
    theirsChanged.add(placed.nodeId);
  }
  for (const [nodeId, strokes] of keep) {
    const base = oursDrawings.get(nodeId) ?? theirDrawings.get(nodeId);
    if (!base || !pageIds.has(base.pageId)) continue;
    const mine = oursDrawings.get(nodeId);
    const drawn = mine ? inkContent(mine.content) : undefined;
    if (mine && drawn && drawn.strokes.length === strokes.length && strokes.every((placed) => placed.nodeId === nodeId && SO.get(placed.key) === placed)) {
      // Nothing moved: at most the strokes got their names. The frame and the
      // points are left as they are, since more may be being drawn right now.
      const names = new Map(strokes.map((placed) => [placed.stroke.id, placed.stroke.n]));
      nodes.push(strokes.some((placed) => renamed.has(placed.key))
        ? { ...mine, content: { ...(mine.content as object), strokes: drawn.strokes.map((stroke) => (names.get(stroke.id) ? { ...stroke, n: names.get(stroke.id) } : stroke)) } }
        : mine);
      continue;
    }
    const node = repack(base, strokes);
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
  return { content, theirsChanged: [...theirsChanged], owed, clashes };
}
