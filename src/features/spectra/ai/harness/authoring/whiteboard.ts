import { SHAPE_KINDS, type ShapeKind } from "../../../whiteboard/shapes";
import { normalizeMath } from "../../../rich-content/markdown";
import { boardWebPicture, cleanBoardFigure } from "../../../whiteboard/figures";
import {
  normalizeWhiteboardContent,
  whiteboardNodeText,
  type WhiteboardContent,
  type WhiteboardEdge,
  type WhiteboardNode,
} from "../../../whiteboard/model";
import { carriedMarkdown } from "./carry-formatting";
import { notFoundMessage } from "./locate";
import {
  addDrawing,
  drawingSummary,
  fitPolylines,
  inkColor,
  INK_MARKS,
  markStrokes,
  pathPolylines,
  sampleInkCorners,
  type InkColor,
  type InkMark,
} from "./whiteboard-ink";
import { AuthoringError, type IdFactory, defaultIdFactory, isPlaceholder, record, truncate } from "./shared";

/*
 * Whiteboards are authored as nodes and edges. The model names each node with
 * a short key and connects keys; Spectra places them with an automatic layout
 * so a diagram never arrives as a pile of overlapping stickies.
 */

export const WHITEBOARD_LAYOUTS = ["flow-down", "flow-right", "cycle", "mind-map", "grid"] as const;
export type WhiteboardLayout = (typeof WHITEBOARD_LAYOUTS)[number];
export const WHITEBOARD_COLORS = ["mint", "gold", "violet", "cyan", "coral", "orange", "plain"] as const;
export type WhiteboardColor = (typeof WHITEBOARD_COLORS)[number];

export type NodeSpec = {
  /** A short unique key, used by edges and later edits. */
  key?: string;
  text: string;
  /** Cards also take a title above their text. */
  title?: string;
  type?: "shape" | "note" | "card" | "text";
  /** A shape's outline; the board draws a rounded rectangle when none is given. */
  shape?: ShapeKind;
  color?: WhiteboardColor;
};
export type EdgeSpec = { from: string; to: string; label?: string };

export type WhiteboardSpec = { nodes: NodeSpec[]; edges?: EdgeSpec[]; layout?: WhiteboardLayout };

/** A page by name, by id, or by its number (1 is the first). */
export type PageRef = string | number;
export const INK_WIDTHS = { fine: 1.5, medium: 2.5, bold: 4.5 } as const;

export type WhiteboardEditOp =
  | { op: "add_nodes"; nodes: NodeSpec[]; edges?: EdgeSpec[]; page?: PageRef; near?: string }
  | { op: "add_page"; name: string; after?: PageRef; subpage?: boolean }
  | { op: "rename_page"; page: PageRef; name: string }
  | { op: "delete_page"; page: PageRef }
  | { op: "mark"; node: string; as: InkMark; to?: string; text?: string; color?: InkColor }
  | {
      op: "draw";
      paths: string[];
      page?: PageRef;
      near?: string;
      at?: [number, number];
      coordinates?: "board";
      size?: number | [number, number];
      tool?: "pen" | "highlighter";
      color?: InkColor;
      width?: keyof typeof INK_WIDTHS;
      label?: string;
    }
  | {
      op: "picture";
      svg?: string;
      url?: string;
      alt: string;
      page?: PageRef;
      near?: string;
      at?: [number, number];
      size?: number | [number, number];
    }
  | { op: "update_node"; node: string; text?: string; title?: string; color?: WhiteboardColor; type?: NodeSpec["type"]; shape?: ShapeKind }
  | { op: "move"; nodes: string[]; near?: string; to?: [number, number]; by?: [number, number]; size?: number | [number, number] }
  | { op: "delete_nodes"; nodes: string[] }
  | { op: "connect"; from: string; to: string; label?: string }
  | { op: "disconnect"; from: string; to: string }
  | { op: "relayout"; layout?: WhiteboardLayout; page?: PageRef }
  | { op: "replace"; find: string; replace: string; all?: boolean };

const NODE_TYPES = new Set(["shape", "note", "card", "text"]);

function checkedShape(value: unknown, label: string): ShapeKind | undefined {
  if (value === undefined) return undefined;
  if (!(SHAPE_KINDS as readonly unknown[]).includes(value))
    throw new AuthoringError(`${label}: shape must be one of ${SHAPE_KINDS.join(", ")}.`);
  return value as ShapeKind;
}

function colorStyle(color: WhiteboardColor | undefined, type: string): Record<string, unknown> {
  if (type === "text") return { color: "var(--text-primary)", fontSize: 28, fontWeight: 650 };
  const accent = color && color !== "plain" ? `var(--accent-${color})` : type === "note" ? "var(--accent-gold)" : "var(--brand-primary)";
  if (color === "plain") return { fill: "var(--bg-elevated)", stroke: "var(--border-default)", color: "var(--text-primary)" };
  return {
    fill: `color-mix(in oklab, ${accent} ${type === "note" ? 28 : 16}%, var(--bg-elevated))`,
    stroke: accent,
    color: "var(--text-primary)",
    ...(type === "shape" ? { radius: 14 } : {}),
  };
}

function nodeSize(type: string, label: string, title?: string) {
  // Characters are measured roughly per type; a heading line is larger. The
  // box widens to its longest word, so a title never breaks mid-word.
  const charWidth = type === "text" ? 15 : 8.5;
  const scale = (line: string) => {
    const level = /^\s{0,3}(#{1,6})\s/.exec(line)?.[1]?.length;
    return level === 1 ? 1.7 : level === 2 ? 1.4 : level ? 1.2 : 1;
  };
  const plain = (line: string) => line.replace(/^\s{0,3}#{1,6}\s+/, "").replace(/[*_`~]|\$/g, "");
  const allLines = [...(title ? [`## ${title}`] : []), ...label.split("\n")];
  const longestWord = Math.max(0, ...allLines.map((line) =>
    Math.max(0, ...plain(line).split(/\s+/).map((word) => word.length * charWidth * scale(line)))));
  const base = type === "card" ? 320 : type === "text" ? 320 : 220;
  const width = Math.min(720, Math.max(base, Math.ceil(longestWord + 40)));
  const lineHeight = type === "text" ? 36 : 24;
  const rows = allLines.reduce((sum, line) => {
    const perLine = Math.max(6, Math.floor((width - 32) / (charWidth * scale(line))));
    return sum + Math.max(1, Math.ceil(plain(line).length / perLine)) * scale(line);
  }, 0);
  const equations = Math.floor((label.match(/\$\$/g)?.length ?? 0) / 2);
  const height = Math.max(type === "text" ? 64 : 96, Math.round(40 + rows * lineHeight + 16 * equations));
  return { width, height: Math.min(480, height) };
}

function slug(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

// ---------------------------------------------------------------- pages and layers

function resolvePage(board: WhiteboardContent, ref: PageRef | undefined, label: string) {
  if (ref === undefined || ref === null || ref === "") return board.pages[0]!;
  if (typeof ref === "number" || /^\d+$/.test(String(ref))) {
    const page = board.pages[Number(ref) - 1];
    if (!page) throw new AuthoringError(`${label}: there is no page ${ref}; the board has ${board.pages.length}.`);
    return page;
  }
  const wanted = String(ref).trim().toLowerCase();
  const loose = board.pages.filter((candidate) => candidate.name.toLowerCase().includes(wanted));
  const page =
    board.pages.find((candidate) => candidate.id === ref) ??
    board.pages.find((candidate) => candidate.name.trim().toLowerCase() === wanted) ??
    (loose.length === 1 ? loose[0] : undefined);
  if (!page) throw new AuthoringError(`${label}: no page is called "${ref}". Pages: ${board.pages.map((entry) => entry.name).join(", ")}.`);
  return page;
}

/** True when the page came from a OneNote notebook: it reads top to bottom, and is never re-laid out. */
function isNotebookPage(board: WhiteboardContent, pageId: string) {
  return board.layers.some((layer) => layer.pageId === pageId && layer.origin === "native") ||
    board.nodes.some((node) => node.pageId === pageId && node.provenance?.source === "onenote");
}

function isNotebook(board: WhiteboardContent) {
  return board.pages.some((page) => isNotebookPage(board, page.id));
}

function isReadOnlyNotebookPage(board: WhiteboardContent, pageId: string) {
  return board.layers.some((layer) => layer.pageId === pageId && layer.origin === "native" && layer.locked);
}

/** The layer new things on a page go to: the first one that can be written, or a new "My notes". */
function writableLayer(board: WhiteboardContent, pageId: string) {
  const found = board.layers.find((layer) => layer.pageId === pageId && !layer.locked && layer.visible);
  if (found) return found.id;
  let id = `layer-notes-${pageId}`;
  while (board.layers.some((layer) => layer.id === id)) id += "-1";
  board.layers.push({ id, pageId, name: "My notes", visible: true, locked: false });
  return id;
}

function isReadOnly(board: WhiteboardContent, node: WhiteboardNode) {
  return Boolean(node.locked) || board.layers.some((layer) => layer.id === node.layerId && layer.locked);
}

function assertWritable(board: WhiteboardContent, node: WhiteboardNode, label: string) {
  if (isReadOnly(board, node))
    throw new AuthoringError(`${label}: ${node.id} is read-only (it belongs to a notebook that can only be read). Add to the page instead, or mark it with ink.`);
}

function boardPoint(value: unknown, label: string, name: string): [number, number] {
  if (!Array.isArray(value) || value.length !== 2 || !value.every((entry) => typeof entry === "number" && Number.isFinite(entry))) {
    throw new AuthoringError(`${label}: ${name} must be [x, y] in board pixels.`);
  }
  return value as [number, number];
}

/** Where something new of this size goes on a page: beside `near`, under a notebook page's last line, or right of a canvas. */
function placeOnPage(board: WhiteboardContent, pageId: string, skip: Set<string>, near?: WhiteboardNode, size?: { width: number; height: number }) {
  const others = board.nodes.filter((node) => node.pageId === pageId && !skip.has(node.id) && !node.hidden);
  if (near) {
    // Beside it, in clear space: past whatever already sits to its right,
    // handwritten notes included, so nothing lands on someone's writing.
    const width = size?.width ?? 220, height = size?.height ?? 120;
    let x = near.x + near.width + 32;
    const y = near.y;
    for (let tries = 0; tries < 40; tries += 1) {
      const blocking = others.filter((node) => node.id !== near.id &&
        node.x < x + width + 16 && x - 16 < node.x + node.width && node.y < y + height + 16 && y - 16 < node.y + node.height);
      if (!blocking.length) break;
      x = Math.max(...blocking.map((node) => node.x + node.width)) + 32;
    }
    return { x: Math.round(x), y: Math.round(y) };
  }
  if (!others.length) return { x: 80, y: 80 };
  if (isNotebookPage(board, pageId)) {
    const lines = others.filter((node) => node.type !== "drawing");
    const left = Math.min(...(lines.length ? lines : others).map((node) => node.x));
    return { x: Math.round(left), y: Math.round(Math.max(...others.map((node) => node.y + node.height)) + 32) };
  }
  const right = Math.max(...others.map((node) => node.x + node.width)) + 120;
  return { x: Math.round(right), y: Math.round(Math.min(...others.map((node) => node.y))) };
}

function buildNode(
  spec: NodeSpec,
  board: WhiteboardContent,
  used: Set<string>,
  ids: IdFactory,
  label: string,
  pageId: string = board.pages[0]!.id,
): WhiteboardNode {
  const nodeText = typeof spec?.text === "string" ? normalizeMath(spec.text).trim() : "";
  const type = spec.type ?? "shape";
  if (!NODE_TYPES.has(type)) throw new AuthoringError(`${label}: node type must be shape, note, card or text.`);
  if (!nodeText && !spec.title?.trim()) throw new AuthoringError(`${label}: node "${spec.key ?? "?"}" has no text.`);
  if (spec.color !== undefined && !(WHITEBOARD_COLORS as readonly string[]).includes(spec.color))
    throw new AuthoringError(`${label}: color must be one of ${WHITEBOARD_COLORS.join(", ")}.`);
  let id = spec.key ? slug(spec.key) : "";
  if (!id || used.has(id)) {
    if (spec.key && used.has(slug(spec.key)))
      throw new AuthoringError(`${label}: the key "${spec.key}" is already used. Keys must be unique.`);
    do id = ids("node");
    while (used.has(id));
  }
  used.add(id);
  const page = pageId;
  const layer = writableLayer(board, page);
  const size = nodeSize(type, nodeText, spec.title);
  const content =
    type === "card"
      ? { title: spec.title?.trim() || nodeText, text: spec.title?.trim() ? nodeText : "" }
      : type === "shape"
        ? { text: nodeText, shape: checkedShape(spec.shape, label) ?? "rounded" }
        : { text: nodeText };
  return {
    id,
    type,
    pageId: page,
    layerId: layer,
    x: 0,
    y: 0,
    ...size,
    rotation: 0,
    zIndex: board.nodes.length + 1,
    accessibilityOrder: board.nodes.length + 1,
    content,
    style: colorStyle(spec.color, type),
    semanticLabel: truncate(spec.title?.trim() || nodeText, 120),
  };
}

function resolveNode(board: WhiteboardContent, ref: string, label: string, field = "node") {
  if (typeof ref !== "string" || !ref.trim()) throw new AuthoringError(`${label}: ${field} is empty.`);
  const byId = board.nodes.find((node) => node.id === ref || node.id === slug(ref));
  if (byId) return byId;
  const wanted = ref.trim().toLowerCase();
  const matches = board.nodes.filter((node) => whiteboardNodeText(node).trim().toLowerCase() === wanted);
  if (matches.length === 1) return matches[0]!;
  const loose = board.nodes.filter((node) => whiteboardNodeText(node).toLowerCase().includes(wanted));
  if (!matches.length && loose.length === 1) return loose[0]!;
  throw new AuthoringError(
    matches.length + loose.length
      ? `${label}: ${field} "${ref}" matches several nodes; use the node key.`
      : `${label}: ${field} "${ref}" matches no node. Use a key from the readback.`,
  );
}

function addEdge(board: WhiteboardContent, spec: EdgeSpec, ids: IdFactory, label: string) {
  const from = resolveNode(board, spec?.from, label, "from");
  const to = resolveNode(board, spec?.to, label, "to");
  if (from.id === to.id) throw new AuthoringError(`${label}: a node cannot connect to itself.`);
  if (from.pageId !== to.pageId) throw new AuthoringError(`${label}: ${from.id} and ${to.id} are on different pages.`);
  if (board.edges.some((edge) => edge.from === from.id && edge.to === to.id)) return;
  let id = ids("edge");
  while (board.edges.some((edge) => edge.id === id)) id = ids("edge");
  const edge: WhiteboardEdge = {
    id,
    pageId: from.pageId,
    layerId: isReadOnly(board, from) ? writableLayer(board, from.pageId) : from.layerId,
    from: from.id,
    to: to.id,
    ...(spec.label?.trim() ? { label: spec.label.trim() } : {}),
    zIndex: board.edges.length,
  };
  board.edges.push(edge);
}

// ---------------------------------------------------------------- layout

function chooseLayout(board: WhiteboardContent): WhiteboardLayout {
  const nodes = board.nodes;
  if (!board.edges.length) return "grid";
  const inDegree = new Map(nodes.map((node) => [node.id, 0]));
  const outDegree = new Map(nodes.map((node) => [node.id, 0]));
  const degree = new Map(nodes.map((node) => [node.id, 0]));
  for (const edge of board.edges) {
    inDegree.set(edge.to, (inDegree.get(edge.to) ?? 0) + 1);
    outDegree.set(edge.from, (outDegree.get(edge.from) ?? 0) + 1);
    degree.set(edge.from, (degree.get(edge.from) ?? 0) + 1);
    degree.set(edge.to, (degree.get(edge.to) ?? 0) + 1);
  }
  const connected = nodes.filter((node) => (degree.get(node.id) ?? 0) > 0);
  if (connected.length >= 3 && connected.every((node) => inDegree.get(node.id)! >= 1 && outDegree.get(node.id)! >= 1))
    return "cycle";
  const hub = Math.max(...degree.values());
  if (nodes.length >= 5 && hub >= Math.ceil((nodes.length - 1) * 0.6)) return "mind-map";
  return nodes.length > 6 ? "flow-down" : "flow-right";
}

function layers(board: WhiteboardContent) {
  const ids = board.nodes.map((node) => node.id);
  const incoming = new Map(ids.map((id) => [id, [] as string[]]));
  const outgoing = new Map(ids.map((id) => [id, [] as string[]]));
  for (const edge of board.edges) {
    outgoing.get(edge.from)?.push(edge.to);
    incoming.get(edge.to)?.push(edge.from);
  }
  const level = new Map<string, number>();
  const roots = ids.filter((id) => !incoming.get(id)!.length);
  const queue = (roots.length ? roots : ids.slice(0, 1)).map((id) => {
    level.set(id, 0);
    return id;
  });
  // Longest-path layering bounded by the node count, so cycles terminate.
  for (let index = 0; index < queue.length && index < ids.length * ids.length; index += 1) {
    const id = queue[index]!;
    for (const next of outgoing.get(id) ?? []) {
      const candidate = level.get(id)! + 1;
      if (candidate < ids.length && candidate > (level.get(next) ?? -1)) {
        level.set(next, candidate);
        queue.push(next);
      }
    }
  }
  const maxLevel = Math.max(0, ...level.values());
  for (const id of ids) if (!level.has(id)) level.set(id, maxLevel + 1);
  const grouped: string[][] = [];
  for (const id of ids) (grouped[level.get(id)!] ??= []).push(id);
  return grouped.filter(Boolean);
}

/**
 * Lays out one page (the first by default), moving only what can be moved;
 * geometry only, content untouched.
 */
export function layoutWhiteboard(board: WhiteboardContent, layout?: WhiteboardLayout, pageId: string = board.pages[0]?.id ?? "") {
  const nodes = board.nodes.filter((node) => (!pageId || node.pageId === pageId) && !isReadOnly(board, node) && node.type !== "drawing");
  const ids = new Set(nodes.map((node) => node.id));
  const view: WhiteboardContent = { ...board, nodes, edges: board.edges.filter((edge) => ids.has(edge.from) && ids.has(edge.to)) };
  layoutNodes(view, layout ?? chooseLayout(view));
  if (!pageId || board.viewport.pageId === pageId || board.pages.length === 1) board.viewport = view.viewport;
  return board;
}

function layoutNodes(board: WhiteboardContent, layout: WhiteboardLayout) {
  const byId = new Map(board.nodes.map((node) => [node.id, node]));
  const place = (id: string, cx: number, cy: number) => {
    const node = byId.get(id)!;
    node.x = Math.round(cx - node.width / 2);
    node.y = Math.round(cy - node.height / 2);
  };
  const ids = board.nodes.map((node) => node.id);
  if (layout === "grid") {
    const columns = Math.min(4, Math.max(1, Math.ceil(Math.sqrt(ids.length))));
    ids.forEach((id, index) => place(id, (index % columns) * 320 + 160, Math.floor(index / columns) * 220 + 110));
  } else if (layout === "cycle") {
    const radius = Math.max(220, (ids.length * 300) / (2 * Math.PI));
    ids.forEach((id, index) => {
      const angle = -Math.PI / 2 + (index / ids.length) * 2 * Math.PI;
      place(id, radius + 200 + Math.cos(angle) * radius, radius + 140 + Math.sin(angle) * radius * 0.8);
    });
  } else if (layout === "mind-map") {
    const degree = new Map(ids.map((id) => [id, 0]));
    for (const edge of board.edges) {
      degree.set(edge.from, degree.get(edge.from)! + 1);
      degree.set(edge.to, degree.get(edge.to)! + 1);
    }
    const hub = ids.reduce((best, id) => (degree.get(id)! > degree.get(best)! ? id : best), ids[0]!);
    const distance = new Map([[hub, 0]]);
    const queue = [hub];
    for (let index = 0; index < queue.length; index += 1) {
      const id = queue[index]!;
      for (const edge of board.edges) {
        const next = edge.from === id ? edge.to : edge.to === id ? edge.from : null;
        if (next && !distance.has(next)) {
          distance.set(next, distance.get(id)! + 1);
          queue.push(next);
        }
      }
    }
    for (const id of ids) if (!distance.has(id)) distance.set(id, 1 + Math.max(...distance.values()));
    const rings = new Map<number, string[]>();
    for (const id of ids) rings.set(distance.get(id)!, [...(rings.get(distance.get(id)!) ?? []), id]);
    const centre = { x: 900, y: 600 };
    for (const [ring, members] of rings) {
      if (ring === 0) {
        place(members[0]!, centre.x, centre.y);
        continue;
      }
      const radius = 300 * ring + Math.max(0, members.length - 8) * 18;
      members.forEach((id, index) => {
        const angle = -Math.PI / 2 + ((index + (ring % 2 ? 0 : 0.5)) / members.length) * 2 * Math.PI;
        place(id, centre.x + Math.cos(angle) * radius * 1.25, centre.y + Math.sin(angle) * radius * 0.8);
      });
    }
  } else {
    const down = layout === "flow-down";
    const groups = layers(board);
    groups.forEach((group, depth) => {
      const breadth = group.length;
      group.forEach((id, index) => {
        const across = (index - (breadth - 1) / 2) * (down ? 300 : 190);
        const along = depth * (down ? 230 : 330);
        place(id, down ? 700 + across : 160 + along, down ? 110 + along : 500 + across);
      });
    });
  }
  // Normalise to a small positive margin and frame the viewport on the result.
  if (board.nodes.length) {
    const minX = Math.min(...board.nodes.map((node) => node.x));
    const minY = Math.min(...board.nodes.map((node) => node.y));
    for (const node of board.nodes) {
      node.x += 80 - minX;
      node.y += 80 - minY;
    }
    const width = Math.max(...board.nodes.map((node) => node.x + node.width)) + 80;
    const height = Math.max(...board.nodes.map((node) => node.y + node.height)) + 80;
    board.viewport = {
      ...board.viewport,
      x: 0,
      y: 0,
      zoom: Math.max(0.35, Math.min(1, 1_400 / width, 900 / height)),
    };
  }
  return board;
}

// ---------------------------------------------------------------- edits

function setNodeText(node: WhiteboardNode, written: string, title?: string) {
  const content = record(node.content);
  const value = typeof content.text === "string" && written !== undefined ? carriedMarkdown(content.text, written) : written;
  if (node.type === "card") {
    node.content = { ...content, ...(title !== undefined ? { title } : {}), ...(value !== undefined ? { text: value } : {}) };
  } else node.content = { ...content, text: value };
  const size = nodeSize(node.type, whiteboardNodeText(node), node.type === "card" ? String(record(node.content).title ?? "") : undefined);
  node.height = Math.max(node.height, size.height);
}

/** Applies node and edge operations to a copy of the board. Throws naming the failing op. */
export function applyWhiteboardEdits(
  content: unknown,
  ops: WhiteboardEditOp[],
  ids: IdFactory = defaultIdFactory(),
  session?: { pageId?: string },
) {
  const board = normalizeWhiteboardContent(structuredClone(content ?? {}));
  if (!Array.isArray(ops) || !ops.length) throw new AuthoringError("No operations were given.");
  const used = new Set(board.nodes.map((node) => node.id));
  const added = new Set<string>();
  const positioned = new Set<string>();
  const relayouts = new Map<string, WhiteboardLayout | "auto">();
  /** The first node of an add_nodes given `near`, and the node it goes beside. */
  const anchors = new Map<string, string>();
  /** A page added or named earlier in this batch: later ops without a page go there, as a person keeps working on the page they just made. */
  let currentPage = session?.pageId;
  const pageFor = (ref: PageRef | undefined, label: string) => {
    const page = ref === undefined || ref === null || ref === ""
      ? board.pages.find((entry) => entry.id === currentPage) ?? resolvePage(board, ref, label)
      : resolvePage(board, ref, label);
    currentPage = page.id;
    return page;
  };
  ops.forEach((op, index) => {
    const label = `Edit ${index + 1} (${String(op?.op)})`;
    switch (op?.op) {
      case "add_nodes": {
        if (!Array.isArray(op.nodes) || !op.nodes.length) throw new AuthoringError(`${label}: nodes is empty.`);
        const near = op.near ? resolveNode(board, op.near, label, "near") : undefined;
        const pageId = near ? near.pageId : pageFor(op.page, label).id;
        currentPage = pageId;
        op.nodes.forEach((spec, position) => {
          const node = buildNode(spec, board, used, ids, `${label} nodes[${position}]`, pageId);
          board.nodes.push(node);
          added.add(node.id);
          if (near && position === 0) anchors.set(node.id, near.id);
        });
        (op.edges ?? []).forEach((edge, position) => addEdge(board, edge, ids, `${label} edges[${position}]`));
        break;
      }
      case "update_node": {
        const node = resolveNode(board, op.node, label);
        assertWritable(board, node, label);
        if (op.type !== undefined) {
          if (!NODE_TYPES.has(op.type)) throw new AuthoringError(`${label}: type must be shape, note, card or text.`);
          const value = whiteboardNodeText(node);
          node.type = op.type;
          node.content = op.type === "card" ? { title: value, text: "" } : op.type === "shape" ? { text: value, shape: checkedShape(op.shape, label) ?? "rounded" } : { text: value };
          node.style = colorStyle(op.color, op.type);
        }
        if (op.shape !== undefined && op.type === undefined) {
          if (node.type !== "shape") throw new AuthoringError(`${label}: only a shape takes a shape; give type "shape" to turn it into one.`);
          node.content = { ...record(node.content), shape: checkedShape(op.shape, label) };
        }
        if (op.text !== undefined || op.title !== undefined)
          setNodeText(node, op.text ?? String(record(node.content).text ?? ""), op.title);
        if (op.color !== undefined) {
          if (!(WHITEBOARD_COLORS as readonly string[]).includes(op.color))
            throw new AuthoringError(`${label}: color must be one of ${WHITEBOARD_COLORS.join(", ")}.`);
          node.style = { ...node.style, ...colorStyle(op.color, node.type) };
        }
        node.semanticLabel = truncate(whiteboardNodeText(node), 120);
        break;
      }
      case "delete_nodes": {
        if (!Array.isArray(op.nodes) || !op.nodes.length) throw new AuthoringError(`${label}: nodes is empty.`);
        const doomed = new Set(
          op.nodes.map((ref) => {
            const node = resolveNode(board, ref, label);
            assertWritable(board, node, label);
            return node.id;
          }),
        );
        board.nodes = board.nodes.filter((node) => !doomed.has(node.id));
        board.edges = board.edges.filter((edge) => !doomed.has(edge.from) && !doomed.has(edge.to));
        break;
      }
      case "move": {
        // What a person does by dragging: the picked objects travel together,
        // keeping their places to each other; one alone may also be resized.
        if (!Array.isArray(op.nodes) || !op.nodes.length) throw new AuthoringError(`${label}: nodes is empty.`);
        const moving = [...new Map(op.nodes.map((ref) => {
          const node = resolveNode(board, ref, label);
          assertWritable(board, node, label);
          if (node.locked) throw new AuthoringError(`${label}: ${node.id} is locked. Ask before unlocking it.`);
          return [node.id, node] as const;
        })).values()];
        const pageId = moving[0]!.pageId;
        if (moving.some((node) => node.pageId !== pageId)) throw new AuthoringError(`${label}: move objects on one page at a time.`);
        const finite = (value: unknown) => typeof value === "number" && Number.isFinite(value);
        if (op.size !== undefined) {
          if (moving.length !== 1) throw new AuthoringError(`${label}: size resizes one object; move the others without it.`);
          const [width, height] = Array.isArray(op.size) ? boardPoint(op.size, label, "size") : finite(op.size) ? [op.size, moving[0]!.height * (op.size / moving[0]!.width)] : [NaN, NaN];
          if (!(width! >= 16 && height! >= 16 && width! <= 6000 && height! <= 6000)) throw new AuthoringError(`${label}: size must be a width, or [width, height], from 16 to 6000.`);
          moving[0]!.width = Math.round(width!);
          moving[0]!.height = Math.round(height!);
        }
        const left = Math.min(...moving.map((node) => node.x)), top = Math.min(...moving.map((node) => node.y));
        const span = {
          width: Math.max(...moving.map((node) => node.x + node.width)) - left,
          height: Math.max(...moving.map((node) => node.y + node.height)) - top,
        };
        const given = [op.near, op.to, op.by].filter((value) => value !== undefined).length;
        if (given > 1) throw new AuthoringError(`${label}: give one of near, to or by.`);
        if (!given && op.size === undefined) throw new AuthoringError(`${label}: say where: near a node, to [x, y], or by [dx, dy].`);
        let dx = 0, dy = 0;
        if (op.near !== undefined) {
          const near = resolveNode(board, op.near, label, "near");
          if (near.pageId !== pageId) throw new AuthoringError(`${label}: near must be on the same page.`);
          const at = placeOnPage(board, pageId, new Set(moving.map((node) => node.id)), near, span);
          dx = at.x - left;
          dy = at.y - top;
        } else if (op.to !== undefined) {
          const [x, y] = boardPoint(op.to, label, "to");
          dx = x - left;
          dy = y - top;
        } else if (op.by !== undefined) {
          [dx, dy] = boardPoint(op.by, label, "by");
        }
        for (const node of moving) {
          node.x = Math.round(node.x + dx);
          node.y = Math.round(node.y + dy);
          if (given) positioned.add(node.id);
        }
        break;
      }
      case "connect":
        addEdge(board, op, ids, label);
        break;
      case "disconnect": {
        const from = resolveNode(board, op.from, label, "from");
        const to = resolveNode(board, op.to, label, "to");
        const before = board.edges.length;
        board.edges = board.edges.filter(
          (edge) => !((edge.from === from.id && edge.to === to.id) || (edge.from === to.id && edge.to === from.id)),
        );
        if (board.edges.length === before) throw new AuthoringError(`${label}: those nodes are not connected.`);
        break;
      }
      case "relayout": {
        if (op.layout !== undefined && !(WHITEBOARD_LAYOUTS as readonly string[]).includes(op.layout))
          throw new AuthoringError(`${label}: layout must be one of ${WHITEBOARD_LAYOUTS.join(", ")}.`);
        const page = resolvePage(board, op.page, label);
        if (isNotebookPage(board, page.id))
          throw new AuthoringError(`${label}: a notebook page keeps its own layout. Place new things with add_nodes (near puts them beside a node).`);
        relayouts.set(page.id, op.layout ?? "auto");
        break;
      }
      case "add_page": {
        const name = typeof op.name === "string" ? op.name.trim() : "";
        if (!name) throw new AuthoringError(`${label}: name is empty.`);
        const after = op.after === undefined ? board.pages.at(-1)! : resolvePage(board, op.after, label);
        let id = `page-${slug(name) || ids("page")}`;
        while (board.pages.some((page) => page.id === id)) id = `page-${ids("page")}`;
        const index = board.pages.findIndex((page) => page.id === after.id) + 1;
        // In a notebook every page after the first is a subpage; subpage nests one deeper.
        const base = after.level ?? 1;
        const level = isNotebook(board) ? Math.min(3, Math.max(2, op.subpage ? base + 1 : base)) : op.subpage ? Math.min(3, base + 1) : undefined;
        board.pages.splice(index, 0, { id, name: truncate(name, 120), ...(level && level > 1 ? { level } : {}) });
        board.layers.push({ id: `layer-${id}`, pageId: id, name: "Layer 1", visible: true, locked: false });
        currentPage = id;
        break;
      }
      case "rename_page": {
        const page = resolvePage(board, op.page, label);
        const name = typeof op.name === "string" ? op.name.trim() : "";
        if (!name) throw new AuthoringError(`${label}: name is empty.`);
        if (isReadOnlyNotebookPage(board, page.id))
          throw new AuthoringError(`${label}: "${page.name}" is in a notebook that can only be read.`);
        page.name = truncate(name, 120);
        break;
      }
      case "delete_page": {
        const page = resolvePage(board, op.page, label);
        if (board.pages.length === 1) throw new AuthoringError(`${label}: a board keeps at least one page.`);
        if (board.pages[0]!.id === page.id && isNotebook(board))
          throw new AuthoringError(`${label}: the first page is the notebook page itself; it cannot be removed from here.`);
        if (isReadOnlyNotebookPage(board, page.id) || board.nodes.some((node) => node.pageId === page.id && isReadOnly(board, node)))
          throw new AuthoringError(`${label}: "${page.name}" holds read-only notebook content.`);
        board.pages = board.pages.filter((entry) => entry.id !== page.id);
        const gone = new Set(board.nodes.filter((node) => node.pageId === page.id).map((node) => node.id));
        board.nodes = board.nodes.filter((node) => !gone.has(node.id));
        board.edges = board.edges.filter((edge) => edge.pageId !== page.id && !gone.has(edge.from) && !gone.has(edge.to));
        board.layers = board.layers.filter((layer) => layer.pageId !== page.id);
        if (board.viewport.pageId === page.id) board.viewport = { ...board.viewport, pageId: board.pages[0]!.id };
        break;
      }
      case "mark": {
        if (!(INK_MARKS as readonly string[]).includes(op.as))
          throw new AuthoringError(`${label}: as must be one of ${INK_MARKS.join(", ")}.`);
        const node = resolveNode(board, op.node, label);
        const target = op.as === "arrow" ? resolveNode(board, op.to ?? "", label, "to") : undefined;
        if (target && target.pageId !== node.pageId) throw new AuthoringError(`${label}: ${node.id} and ${target.id} are on different pages.`);
        // Words inside a printout are marked where they are printed.
        const words = op.text?.trim() ? printoutWords(node, op.text, label) : undefined;
        const { tool, lines } = markStrokes(op.as, words ? { ...words, id: `${node.id}:${op.text}` } : node, target);
        const id = addDrawing(board, {
          pageId: node.pageId,
          layerId: writableLayer(board, node.pageId),
          lines,
          tool,
          color: inkColor(op.color, tool, label, tool === "highlighter" ? "yellow" : "red"),
          width: tool === "highlighter" ? (words ? Math.max(10, Math.min(28, words.height / Math.max(1, words.rows) * 0.8)) : 16) : 2.5,
        });
        const drawing = board.nodes.find((entry) => entry.id === id);
        if (drawing) drawing.semanticLabel = truncate(`${op.as === "highlight" ? "Highlight" : `Ink ${op.as}`} on ${words ? `"${op.text!.trim()}"` : whiteboardNodeText(node) || node.id}`, 120);
        used.add(id);
        added.add(id);
        break;
      }
      case "draw": {
        if (!Array.isArray(op.paths) || !op.paths.length) throw new AuthoringError(`${label}: paths is empty.`);
        if (op.paths.length > 80) throw new AuthoringError(`${label}: at most 80 paths in one drawing.`);
        const tool = op.tool ?? "pen";
        if (tool !== "pen" && tool !== "highlighter") throw new AuthoringError(`${label}: tool must be pen or highlighter.`);
        if (op.width !== undefined && !(op.width in INK_WIDTHS)) throw new AuthoringError(`${label}: width must be fine, medium or bold.`);
        if (op.at !== undefined && op.near !== undefined) throw new AuthoringError(`${label}: give one of at or near.`);
        if (op.coordinates !== undefined && op.coordinates !== "board") throw new AuthoringError(`${label}: coordinates must be "board".`);
        if (op.coordinates === "board" && (op.at !== undefined || op.near !== undefined || op.size !== undefined))
          throw new AuthoringError(`${label}: paths in board coordinates already have positions and sizes. Omit at, near and size.`);
        const near = op.near ? resolveNode(board, op.near, label, "near") : undefined;
        const page = near ? board.pages.find((entry) => entry.id === near.pageId)! : pageFor(op.page, label);
        currentPage = page.id;
        const raw = pathPolylines(op.paths, label);
        const xs = raw.flat().map((point) => point[0]), ys = raw.flat().map((point) => point[1]);
        let lines = raw;
        if (op.coordinates === "board") {
          if (xs.concat(ys).some((coordinate) => !Number.isFinite(coordinate) || Math.abs(coordinate) > 999_800) ||
              Math.max(...xs) - Math.min(...xs) > 99_600 || Math.max(...ys) - Math.min(...ys) > 99_600)
            throw new AuthoringError(`${label}: the drawing exceeds the board's coordinate limits.`);
        } else {
          const naturalWidth = Math.max(1, Math.max(...xs) - Math.min(...xs)), naturalHeight = Math.max(1, Math.max(...ys) - Math.min(...ys));
          const clampSize = (value: number) => Math.max(8, Math.min(2_400, Number(value) || 0));
          let width: number, height: number;
          if (Array.isArray(op.size)) [width, height] = [clampSize(op.size[0]), clampSize(op.size[1])];
          else if (typeof op.size === "number") {
            width = clampSize(op.size);
            height = clampSize((width / naturalWidth) * naturalHeight);
          } else {
            const scale = Math.min(1, 480 / Math.max(naturalWidth, naturalHeight));
            [width, height] = [naturalWidth * scale, naturalHeight * scale];
          }
          const at = op.at === undefined ? undefined : boardPoint(op.at, label, "at");
          const origin = at ? { x: at[0], y: at[1] } : placeOnPage(board, page.id, new Set(), near, { width, height });
          lines = fitPolylines(raw, { ...origin, width, height });
        }
        const id = addDrawing(board, {
          pageId: page.id,
          layerId: writableLayer(board, page.id),
          lines: sampleInkCorners(lines),
          tool,
          color: inkColor(op.color, tool, label, tool === "highlighter" ? "yellow" : "black"),
          width: tool === "highlighter" ? 16 : INK_WIDTHS[op.width ?? "medium"],
        });
        const drawing = board.nodes.find((entry) => entry.id === id);
        if (drawing && op.label?.trim()) drawing.semanticLabel = truncate(op.label.trim(), 120);
        used.add(id);
        added.add(id);
        break;
      }
      case "picture": {
        if ((op.svg === undefined) === (op.url === undefined)) throw new AuthoringError(`${label}: give one of svg (a figure you draw) or url (a picture on the web).`);
        const alt = typeof op.alt === "string" ? op.alt.trim() : "";
        if (!alt) throw new AuthoringError(`${label}: alt says what the picture shows; it is empty.`);
        if (op.at !== undefined && op.near !== undefined) throw new AuthoringError(`${label}: give one of at or near.`);
        let figure: ReturnType<typeof cleanBoardFigure> | undefined;
        if (op.svg !== undefined) {
          try {
            figure = cleanBoardFigure(op.svg);
          } catch (error) {
            throw new AuthoringError(`${label}: ${error instanceof Error ? error.message : "svg is not a figure."}`);
          }
        } else if (!boardWebPicture(op.url)) throw new AuthoringError(`${label}: url must be a picture's https address.`);
        const clampSize = (value: unknown) => Math.max(40, Math.min(2_400, Number(value) || 0));
        // A figure keeps its own shape; a web picture is shown whole inside its box.
        const ratio = figure ? figure.height / figure.width : 2 / 3;
        let width: number, height: number;
        if (Array.isArray(op.size)) [width, height] = [clampSize(op.size[0]), clampSize(op.size[1])];
        else {
          width = typeof op.size === "number" ? clampSize(op.size) : Math.min(560, Math.max(240, figure?.width ?? 420));
          height = clampSize(width * ratio);
        }
        const near = op.near ? resolveNode(board, op.near, label, "near") : undefined;
        const page = near ? board.pages.find((entry) => entry.id === near.pageId)! : pageFor(op.page, label);
        currentPage = page.id;
        const at = op.at === undefined ? undefined : boardPoint(op.at, label, "at");
        const origin = at ? { x: at[0], y: at[1] } : placeOnPage(board, page.id, new Set(), near, { width, height });
        let id = slug(alt).slice(0, 40) || "picture";
        while (used.has(id)) {
          do id = ids("node");
          while (used.has(id));
        }
        used.add(id);
        board.nodes.push({
          id,
          type: "image",
          pageId: page.id,
          layerId: writableLayer(board, page.id),
          x: Math.round(origin.x),
          y: Math.round(origin.y),
          width: Math.round(width),
          height: Math.round(height),
          rotation: 0,
          zIndex: board.nodes.length + 1,
          accessibilityOrder: board.nodes.length + 1,
          content: figure ? { figure: figure.svg, name: truncate(alt, 120) } : { url: op.url!.trim(), name: truncate(alt, 120) },
          semanticLabel: truncate(alt, 120),
        });
        added.add(id);
        positioned.add(id);
        break;
      }
      case "replace": {
        if (!op.find) throw new AuthoringError(`${label}: \`find\` is empty.`);
        const writable = board.nodes.filter((node) => !isReadOnly(board, node));
        const hits = writable.filter((node) => whiteboardNodeText(node).includes(op.find));
        const count = hits.reduce((sum, node) => sum + whiteboardNodeText(node).split(op.find).length - 1, 0) +
          board.edges.reduce((sum, edge) => sum + (edge.label?.split(op.find).length ?? 1) - 1, 0);
        if (!count)
          throw new AuthoringError(
            notFoundMessage(label, "find", op.find, [...writable.map(whiteboardNodeText), ...board.edges.map((edge) => edge.label ?? "")].join("\n"), "the board"),
          );
        if (count > 1 && !op.all) throw new AuthoringError(`${label}: \`find\` text appears ${count} times. Set "all": true or include more text.`);
        for (const node of writable) {
          const content = record(node.content);
          const next = { ...content };
          for (const key of ["text", "title"] as const)
            if (typeof content[key] === "string") next[key] = carriedMarkdown(content[key] as string, (content[key] as string).split(op.find).join(op.replace));
          node.content = next;
        }
        for (const edge of board.edges) if (edge.label) edge.label = edge.label.split(op.find).join(op.replace);
        break;
      }
      default:
        throw new AuthoringError(
          `${label}: unknown operation. Use add_nodes, update_node, move, delete_nodes, connect, disconnect, relayout, replace, add_page, rename_page, delete_page, mark, draw or picture.`,
        );
    }
  });
  // New nodes, page by page. A page that held nothing before is laid out whole;
  // on a page already arranged by hand (or a notebook page) they go beside
  // what they were added near, under a notebook's last line, or to the right.
  const placedBefore = new Set(board.nodes.filter((node) => !added.has(node.id)).map((node) => node.id));
  for (const page of board.pages) {
    const explicit = relayouts.get(page.id);
    if (explicit) {
      layoutWhiteboard(board, explicit === "auto" ? undefined : explicit, page.id);
      continue;
    }
    const fresh = board.nodes.filter((node) => node.pageId === page.id && added.has(node.id) && !positioned.has(node.id) && node.type !== "drawing");
    if (!fresh.length) continue;
    const existing = board.nodes.filter((node) => node.pageId === page.id && (placedBefore.has(node.id) || positioned.has(node.id)));
    const notebook = isNotebookPage(board, page.id);
    if (!existing.length && !notebook && !fresh.some((node) => anchors.has(node.id))) {
      layoutWhiteboard(board, undefined, page.id);
      continue;
    }
    const skip = new Set(fresh.map((node) => node.id));
    let cursor: { x: number; y: number } | undefined;
    for (const node of fresh) {
      const nearId = anchors.get(node.id);
      const anchor = nearId ? board.nodes.find((entry) => entry.id === nearId) : undefined;
      const at = anchor || !cursor ? placeOnPage(board, page.id, skip, anchor, node) : cursor;
      node.x = at.x;
      node.y = at.y;
      skip.delete(node.id);
      // The next one follows this one: down a notebook page, down a column on a canvas.
      cursor = { x: at.x, y: at.y + node.height + (notebook ? 16 : 40) };
    }
  }
  const result = normalizeWhiteboardContent(board);
  if (session) session.pageId = currentPage;
  return result;
}

export function whiteboardFromSpec(spec: WhiteboardSpec, ids: IdFactory = defaultIdFactory()) {
  if (!Array.isArray(spec?.nodes) || !spec.nodes.length) throw new AuthoringError("nodes: give at least one node.");
  if (spec.layout !== undefined && !(WHITEBOARD_LAYOUTS as readonly string[]).includes(spec.layout))
    throw new AuthoringError(`layout must be one of ${WHITEBOARD_LAYOUTS.join(", ")}.`);
  const ops: WhiteboardEditOp[] = [{ op: "add_nodes", nodes: spec.nodes, edges: spec.edges }];
  if (spec.layout) ops.push({ op: "relayout", layout: spec.layout });
  return applyWhiteboardEdits(null, ops, ids);
}

// ---------------------------------------------------------------- reading

function overlaps(left: WhiteboardNode, right: WhiteboardNode) {
  return left.x < right.x + right.width && right.x < left.x + left.width && left.y < right.y + right.height && right.y < left.y + left.height;
}

export function whiteboardProblems(content: unknown) {
  const board = normalizeWhiteboardContent(content);
  const problems: string[] = [];
  const visible = board.nodes.filter((node) => !node.hidden && node.type !== "frame" && node.type !== "group" && node.type !== "drawing");
  for (const node of visible)
    if (["shape", "note", "card", "text"].includes(node.type) && isPlaceholder(whiteboardNodeText(node)))
      problems.push(`node ${node.id} is empty or placeholder text`);
  let overlapCount = 0;
  for (let i = 0; i < visible.length; i += 1)
    for (let j = i + 1; j < visible.length; j += 1)
      if (
        visible[i]!.pageId === visible[j]!.pageId &&
        !visible[i]!.parentId &&
        !visible[j]!.parentId &&
        !isNotebookPage(board, visible[i]!.pageId) &&
        overlaps(visible[i]!, visible[j]!)
      )
        overlapCount += 1;
  if (overlapCount) problems.push(`${overlapCount} pair${overlapCount === 1 ? "" : "s"} of nodes overlap; relayout fixes this`);
  const connected = new Set(board.edges.flatMap((edge) => [edge.from, edge.to]));
  const loose = board.edges.length ? visible.filter((node) => node.type !== "text" && !connected.has(node.id)) : [];
  if (loose.length && loose.length < visible.length)
    problems.push(`unconnected: ${loose.map((node) => node.id).join(", ")}`);
  return problems;
}

type PrintedLine = { text: string; box: [number, number, number, number] };

function printedLines(node: WhiteboardNode): PrintedLine[] {
  const lines = record(node.content).printoutLines;
  return Array.isArray(lines)
    ? lines.filter((line): line is PrintedLine => typeof line?.text === "string" && Array.isArray(line.box) && line.box.length === 4)
    : [];
}

const folded = (value: string) => value.toLowerCase().replace(/[‘’‛`´]/g, "'").replace(/[“”]/g, '"').replace(/[^\p{L}\p{N}']+/gu, " ").trim();

/** Where some words sit in a printout, in board px: one line, part of one, or a run of lines. */
function printoutWords(node: WhiteboardNode, text: string, label: string) {
  const lines = printedLines(node);
  if (!lines.length) throw new AuthoringError(`${label}: text marks words inside a printout or picture with readable words; ${node.id} has none, so mark the whole node.`);
  // A printout inside a note is placed by its frame in that note.
  const frame = node.type === "image" ? [0, 0, 1, 1] : record(node.content).printoutFrame;
  if (!Array.isArray(frame) || frame.length !== 4)
    throw new AuthoringError(`${label}: the words in ${node.id} can be read but not placed; mark the whole node.`);
  const [fx, fy, fw, fh] = frame as number[];
  const wanted = folded(text);
  const box = (from: number, to: number, start = 0, end = 1) => {
    const run = lines.slice(from, to + 1);
    const left = Math.min(...run.map((line) => line.box[0])), right = Math.max(...run.map((line) => line.box[0] + line.box[2]));
    const top = Math.min(...run.map((line) => line.box[1])), bottom = Math.max(...run.map((line) => line.box[1] + line.box[3]));
    const x = left + (right - left) * start, width = (right - left) * Math.max(0.02, end - start);
    return { x: node.x + (fx! + x * fw!) * node.width, y: node.y + (fy! + top * fh!) * node.height,
      width: width * fw! * node.width, height: (bottom - top) * fh! * node.height, rows: run.length };
  };
  for (let index = 0; index < lines.length; index += 1) {
    const line = folded(lines[index]!.text);
    const at = line.indexOf(wanted);
    if (at < 0) continue;
    // A word or phrase within the line: its share of the line's letters.
    return wanted.length >= line.length * 0.8 ? box(index, index) : box(index, index, at / line.length, (at + wanted.length) / line.length);
  }
  for (let index = 0; index < lines.length; index += 1)
    for (let end = index + 1; end < Math.min(lines.length, index + 12); end += 1) {
      const run = folded(lines.slice(index, end + 1).map((line) => line.text).join(" "));
      if (run.includes(wanted) && folded(lines[index]!.text).split(" ").some((word) => wanted.startsWith(word))) return box(index, end);
      if (run.length > wanted.length * 2) break;
    }
  throw new AuthoringError(`${label}: "${truncate(text, 60)}" is not among the words read in ${node.id}; quote them as the readback shows them.`);
}

const NAMED_INKS: Array<[string, [number, number, number]]> = [
  ["black", [31, 31, 31]], ["grey", [128, 128, 128]], ["blue", [47, 95, 179]], ["light blue", [127, 211, 247]], ["red", [194, 59, 59]],
  ["green", [46, 125, 79]], ["light green", [139, 224, 139]], ["purple", [122, 79, 181]], ["yellow", [224, 180, 0]], ["pink", [208, 69, 142]], ["orange", [232, 112, 60]],
];

/** A stroke colour by its nearest plain name. */
function inkName(hex: string) {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!match) return "black";
  const rgb = [0, 2, 4].map((at) => parseInt(match[1]!.slice(at, at + 2), 16));
  let best = NAMED_INKS[0]!;
  let distance = Infinity;
  for (const named of NAMED_INKS) {
    const d = named[1].reduce((sum, channel, index) => sum + (channel - rgb[index]!) ** 2, 0);
    if (d < distance) [best, distance] = [named, d];
  }
  return best[0];
}

/** Where ink is, in what colours, and the words it sits on or beside, so the model knows where to look. */
function inkPlace(board: WhiteboardContent, node: WhiteboardNode) {
  const content = node.content && typeof node.content === "object" ? (node.content as { strokes?: Array<{ color?: unknown }> }) : {};
  const colours = [...new Set((Array.isArray(content.strokes) ? content.strokes : []).map((stroke) => inkName(typeof stroke.color === "string" ? stroke.color : "")))];
  const area = `at x ${Math.round(node.x)}–${Math.round(node.x + node.width)}, y ${Math.round(node.y)}–${Math.round(node.y + node.height)}`;
  const worded = board.nodes.filter((other) => other.pageId === node.pageId && other.id !== node.id && other.type !== "drawing" && !other.hidden);
  const gap = (other: WhiteboardNode) =>
    Math.hypot(
      Math.max(0, other.x - (node.x + node.width), node.x - (other.x + other.width)),
      Math.max(0, other.y - (node.y + node.height), node.y - (other.y + other.height)),
    );
  const nearest = worded.map((other) => ({ other, gap: gap(other) })).sort((left, right) => left.gap - right.gap)[0];
  const words = nearest ? truncate((whiteboardNodeText(nearest.other) || printedLines(nearest.other).map((line) => line.text).join(" ")).replace(/\s+/g, " ").trim(), 50) : "";
  const near = nearest && nearest.gap <= 120 ? `, ${nearest.gap === 0 ? "over" : "beside"} ${nearest.other.id}${words ? ` "${words}"` : nearest.other.type === "image" ? " (a picture)" : ""}` : "";
  return `${colours.length ? `${colours.join(" and ")}, ` : ""}${area}${near}`;
}

function nodeLine(board: WhiteboardContent, node: WhiteboardNode) {
  const flags = isReadOnly(board, node) ? " read-only" : "";
  if (node.type === "drawing")
    return `- ${node.id} (ink${flags}): ${drawingSummary(node)}, ${inkPlace(board, node)}${node.semanticLabel && node.semanticLabel !== "Ink" ? `, ${truncate(node.semanticLabel, 80)}` : ""}`;
  if (node.type === "image") {
    const content = record(node.content);
    const name = typeof content.name === "string" ? content.name : node.semanticLabel ?? "picture";
    const printed = printedLines(node).map((line) => line.text).join(" / ");
    return printed
      ? `- ${node.id} (printout${flags}, words can be marked with mark text): ${truncate(printed, 2_400)}`
      : `- ${node.id} (${typeof content.figure === "string" ? "figure" : "picture"}${flags}): ${truncate(name, 80)}, ${Math.round(node.width)}×${Math.round(node.height)} at ${Math.round(node.x)}, ${Math.round(node.y)}`;
  }
  const value = whiteboardNodeText(node).replace(/\n+/g, " / ");
  const printed = printedLines(node).map((line) => line.text).join(" / ");
  return `- ${node.id} (${node.type}${flags}): ${truncate(value, 160)}${printed ? `; printed in it${record(node.content).printoutFrame ? " (words can be marked with mark text)" : ""}: ${truncate(printed, 2_400)}` : ""}`;
}

/** Ink is read here only by where it is: what it says or draws is seen with view_board. */
function inkNote(board: WhiteboardContent) {
  const ink = board.nodes.filter((node) => node.type === "drawing" && !node.hidden).length;
  return ink ? `
${ink} ink drawing${ink === 1 ? "" : "s"} (handwriting, marks, sketches) listed by place only: look at them with view_board (node or region for a close look).` : "";
}

export function whiteboardOutline(content: unknown, max = 4_000) {
  const board = normalizeWhiteboardContent(content);
  const note = inkNote(board);
  return truncate(outlineBody(board, Math.max(400, max - note.length)) + note, max);
}

function outlineBody(board: WhiteboardContent, max: number) {
  const edges = (pageId?: string) =>
    board.edges.filter((edge) => !pageId || edge.pageId === pageId).map((edge) => `- ${edge.from} → ${edge.to}${edge.label ? ` "${edge.label}"` : ""}`);
  if (board.pages.length <= 1 && !isNotebook(board)) {
    const nodes = board.nodes.map((node) => nodeLine(board, node));
    return truncate([`Nodes:`, ...nodes, ...(edges().length ? ["Edges:", ...edges()] : [])].join("\n"), max);
  }
  // Several pages (a notebook section, say): each page with what is on it, top to bottom.
  const lines: string[] = [];
  board.pages.forEach((page, index) => {
    const readOnly = isReadOnlyNotebookPage(board, page.id);
    lines.push(`Page ${index + 1}: "${page.name}"${(page.level ?? 1) > 1 ? " (subpage)" : ""}${readOnly ? " (read-only notebook)" : ""}`);
    const nodes = board.nodes
      .filter((node) => node.pageId === page.id)
      .sort((left, right) => left.y - right.y || left.x - right.x);
    lines.push(...(nodes.length ? nodes.map((node) => nodeLine(board, node)) : ["- (empty)"]));
    const pageEdges = edges(page.id);
    if (pageEdges.length) lines.push("Edges:", ...pageEdges);
  });
  return truncate(lines.join("\n"), max);
}

export function whiteboardReadback(content: unknown, previous?: unknown) {
  const board = normalizeWhiteboardContent(content);
  const lines = [`${board.pages.length > 1 ? `${board.pages.length} pages, ` : ""}${board.nodes.length} nodes, ${board.edges.length} connections.`];
  const problems = whiteboardProblems(board);
  if (problems.length) lines.push(`Problems: ${problems.join("; ")}.`);
  if (previous) {
    const before = normalizeWhiteboardContent(previous);
    const signature = (node: WhiteboardNode) => (node.type === "drawing" ? `ink:${drawingSummary(node)}` : whiteboardNodeText(node));
    const prior = new Map(before.nodes.map((node) => [node.id, node]));
    const currentIds = new Set(board.nodes.map((node) => node.id));
    const changed = board.nodes.flatMap((node) => {
      const old = prior.get(node.id);
      if (!old || signature(old) !== signature(node)) {
        const label = node.type === "drawing" ? `ink, ${drawingSummary(node)}` : truncate(whiteboardNodeText(node), 80);
        return [`${node.id}: ${label}`];
      }
      const moved = old.x !== node.x || old.y !== node.y || old.pageId !== node.pageId;
      const resized = old.width !== node.width || old.height !== node.height;
      return moved || resized ? [`${node.id}: ${[moved && "moved", resized && "resized"].filter(Boolean).join(" and ")}`] : [];
    });
    const removed = before.nodes.filter((node) => !currentIds.has(node.id));
    if (changed.length)
      lines.push(`Changed or new: ${changed.slice(0, 16).join("; ")}${changed.length > 16 ? `; ${changed.length - 16} more` : ""}`);
    const pagesBefore = before.pages.map((page) => page.name).join("|"), pagesAfter = board.pages.map((page) => page.name).join("|");
    if (pagesBefore !== pagesAfter) lines.push(`Pages: ${board.pages.map((page, index) => `${index + 1}. ${page.name}`).join("; ")}.`);
    if (removed.length) lines.push(`Removed: ${removed.map((node) => node.id).join(", ")}`);
    if (board.edges.length !== before.edges.length) lines.push(`Connections: ${before.edges.length} → ${board.edges.length}.`);
  } else lines.push(whiteboardOutline(board, 2_400));
  return lines.join("\n");
}
