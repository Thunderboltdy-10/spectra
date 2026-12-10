import { shapeKind, shapePath } from "./shapes";
import { boardPictureSource } from "./figures";
import { parseDelimited } from "../sheets/model";
import {
  createWhiteboardNode,
  normalizeWhiteboardContent,
  whiteboardNodeText,
  type WhiteboardContent,
  type WhiteboardNode,
} from "./model";

export type WhiteboardImportResult = {
  content: WhiteboardContent;
  format: "json" | "csv" | "svg";
  importedNodes: number;
  warnings: string[];
};

function escapeXml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function finite(value: string | null, fallback: number) {
  if (value === null || value.trim() === "") return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Where an SVG object sits: the box Spectra's own export records, a circle or
 * ellipse from its centre and radii, a path from where it is moved to, and a
 * rectangle or text from its corner.
 */
function svgBox(element: Element, geometry: Element) {
  const recorded = element.getAttribute("data-spectra-box")?.trim().split(/\s+/).map(Number);
  if (recorded?.length === 4 && recorded.every(Number.isFinite)) {
    const [x, y, width, height] = recorded as [number, number, number, number];
    return { x, y, width, height };
  }
  const tag = geometry.tagName.toLowerCase();
  if (tag === "circle" || tag === "ellipse") {
    const radiusX = finite(geometry.getAttribute(tag === "circle" ? "r" : "rx"), 40);
    const radiusY = finite(geometry.getAttribute(tag === "circle" ? "r" : "ry"), radiusX);
    return {
      x: finite(geometry.getAttribute("cx"), radiusX) - radiusX,
      y: finite(geometry.getAttribute("cy"), radiusY) - radiusY,
      width: radiusX * 2,
      height: radiusY * 2,
    };
  }
  if (tag === "path") {
    const moved = geometry.getAttribute("transform")?.match(/translate\(\s*(-?[\d.]+)[\s,]+(-?[\d.]+)/);
    return { x: finite(moved?.[1] ?? null, 0), y: finite(moved?.[2] ?? null, 0), width: 120, height: 80 };
  }
  return {
    x: finite(geometry.getAttribute("x"), 0),
    y: finite(geometry.getAttribute("y"), 0),
    width: finite(geometry.getAttribute("width"), 120),
    height: finite(geometry.getAttribute("height"), 80),
  };
}

export function buildWhiteboardPackage(content: WhiteboardContent) {
  return JSON.stringify(
    {
      format: "spectra-whiteboard",
      version: 1,
      exportedAt: new Date().toISOString(),
      content,
    },
    null,
    2,
  );
}

export function buildWhiteboardSvg(
  content: WhiteboardContent,
  pageId = content.viewport.pageId,
  nodeIds?: ReadonlySet<string>,
) {
  const pageNodes = content.nodes.filter(
    (node) =>
      node.pageId === pageId &&
      !node.hidden &&
      (!nodeIds || nodeIds.has(node.id)),
  );
  const pageNodeIds = new Set(pageNodes.map((node) => node.id));
  const pageEdges = content.edges.filter(
    (edge) =>
      edge.pageId === pageId &&
      pageNodeIds.has(edge.from) &&
      pageNodeIds.has(edge.to),
  );
  const bounds = pageNodes.reduce(
    (current, node) => ({
      minimumX: Math.min(current.minimumX, node.x - 40),
      minimumY: Math.min(current.minimumY, node.y - 40),
      maximumX: Math.max(current.maximumX, node.x + node.width + 40),
      maximumY: Math.max(current.maximumY, node.y + node.height + 40),
    }),
    { minimumX: 0, minimumY: 0, maximumX: 1200, maximumY: 800 },
  );
  const { minimumX, minimumY, maximumX, maximumY } = bounds;
  const byId = new Map(pageNodes.map((node) => [node.id, node]));
  const lines = pageEdges.flatMap((edge) => {
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    if (!from || !to) return [];
    const x1 = from.x + from.width / 2;
    const y1 = from.y + from.height / 2;
    const x2 = to.x + to.width / 2;
    const y2 = to.y + to.height / 2;
    return [
      `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#68736d" stroke-width="2" marker-end="url(#arrow)"/>`,
      // A concept map's meaning is in its labels. The export drew the lines and
      // dropped every label, so "cause of" and "example of" left the file.
      ...(edge.label
        ? [
            `<text x="${(x1 + x2) / 2}" y="${(y1 + y2) / 2}" fill="#5d6761" font-family="Inter, system-ui, sans-serif" font-size="12" text-anchor="middle" paint-order="stroke" stroke="#fbfbf8" stroke-width="4">${escapeXml(edge.label)}</text>`,
          ]
        : []),
    ];
  });
  const objects = [...pageNodes]
    .sort((left, right) => left.zIndex - right.zIndex)
    .map((node) => {
      const fill = String(
        node.style?.fill ?? (node.type === "note" ? "color-mix(in oklab, var(--accent-gold) 28%, var(--bg-elevated))" : "var(--bg-elevated)"),
      );
      const stroke = String(node.style?.stroke ?? "#d5d7d2");
      const text = escapeXml(
        // What the object says; its kind ("Sticky note") only when it says nothing.
        whiteboardNodeText(node) || node.semanticLabel || node.type,
      );
      const fontSize = Number(node.style?.fontSize) || 14;
      const textLines = text
        .split(/\r?\n/)
        .flatMap((line) =>
          line.length > 46
            ? (line.match(/.{1,46}(?:\s|$)/g)?.map((part) => part.trim()) ?? [
                line,
              ])
            : [line],
        )
        .slice(
          0,
          Math.max(1, Math.floor((node.height - 20) / (fontSize * 1.3))),
        );
      const tspans = textLines
        .map(
          (line, index) =>
            `<tspan x="${node.x + 12}" y="${node.y + 18 + index * fontSize * 1.3}">${line}</tspan>`,
        )
        .join("");
      const picture = node.type === "image" ? boardPictureSource(node.content) : undefined;
      if (picture)
        return `<g data-spectra-node="${escapeXml(node.id)}" data-spectra-type="image" data-spectra-box="${node.x} ${node.y} ${node.width} ${node.height}" transform="rotate(${node.rotation} ${node.x + node.width / 2} ${node.y + node.height / 2})"><image href="${escapeXml(picture)}" x="${node.x}" y="${node.y}" width="${node.width}" height="${node.height}" preserveAspectRatio="xMidYMid meet"><title>${escapeXml(node.semanticLabel ?? "Picture")}</title></image></g>`;
      const shape = node.type === "shape" ? shapeKind((node.content as Record<string, unknown> | undefined)?.shape) : undefined;
      return `<g data-spectra-node="${escapeXml(node.id)}" data-spectra-type="${node.type}" data-spectra-box="${node.x} ${node.y} ${node.width} ${node.height}"${shape ? ` data-spectra-shape="${shape}"` : ""} transform="rotate(${node.rotation} ${node.x + node.width / 2} ${node.y + node.height / 2})">${node.type === "shape" ? `<path transform="translate(${node.x} ${node.y})" d="${shapePath(shape ?? "rounded", node.width, node.height, 0.75)}" fill="${escapeXml(fill)}" stroke="${escapeXml(stroke)}" stroke-width="1.5"/>` : `<rect x="${node.x}" y="${node.y}" width="${node.width}" height="${node.height}" rx="${node.type === "note" ? 8 : 12}" fill="${escapeXml(fill)}" stroke="${escapeXml(stroke)}"/>`}<text font-family="sans-serif" font-size="${fontSize}" font-weight="600" fill="#29352f">${tspans}</text></g>`;
    });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minimumX} ${minimumY} ${maximumX - minimumX} ${maximumY - minimumY}" role="img" aria-label="Spectra whiteboard export"><defs><marker id="arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0 0 L8 4 L0 8 Z" fill="#68736d"/></marker></defs><rect x="${minimumX}" y="${minimumY}" width="${maximumX - minimumX}" height="${maximumY - minimumY}" fill="#fbfbf8"/>${lines.join("")}${objects.join("")}</svg>`;
}

function importCsv(
  source: string,
  current: WhiteboardContent,
  pageId: string,
  layerId: string,
) {
  const rows = parseDelimited(source);
  if (!rows.length) throw new Error("No CSV values were found.");
  const next = structuredClone(current);
  const imported: WhiteboardNode[] = [];
  const MOST_ROWS = 500;
  const MOST_COLUMNS = 50;
  const extraRows = rows.slice(MOST_ROWS).filter((row) => row.some((value) => value.trim())).length;
  const widest = rows.slice(0, MOST_ROWS).reduce((most, row) => Math.max(most, row.length), 0);
  rows.slice(0, MOST_ROWS).forEach((row, rowIndex) =>
    row.slice(0, MOST_COLUMNS).forEach((value, columnIndex) => {
      if (!value.trim()) return;
      const node = createWhiteboardNode(
        "note",
        pageId,
        layerId,
        80 + columnIndex * 270,
        80 + rowIndex * 180,
        next.nodes.length + imported.length + 1,
      );
      node.id = `csv-${crypto.randomUUID()}`;
      node.content = { text: value.slice(0, 20_000) };
      node.provenance = { source: "CSV import", createdAt: Date.now() };
      imported.push(node);
    }),
  );
  next.nodes.push(...imported);
  return {
    content: next,
    format: "csv" as const,
    importedNodes: imported.length,
    warnings: [
      "CSV contains no connectors, geometry, comments, or styles; values were placed as an editable sticky grid.",
      ...(extraRows ? [`Only the first ${MOST_ROWS} rows fit on the board: ${extraRows} more ${extraRows === 1 ? "row was" : "rows were"} left out.`] : []),
      ...(widest > MOST_COLUMNS ? [`Only the first ${MOST_COLUMNS} columns fit on the board: columns past that were left out.`] : []),
    ],
  };
}

function importSvg(
  source: string,
  current: WhiteboardContent,
  pageId: string,
  layerId: string,
) {
  if (/<(?:script|foreignObject|iframe|object|embed)\b/i.test(source))
    throw new Error(
      "SVG quarantined because it contains active or embedded document content.",
    );
  if (
    /\son[a-z]+\s*=|(?:href|src)\s*=\s*["'](?:https?:|data:text\/html|javascript:)/i.test(
      source,
    )
  )
    throw new Error(
      "SVG quarantined because it contains executable handlers or external resources.",
    );
  const document = new DOMParser().parseFromString(source, "image/svg+xml");
  if (document.querySelector("parsererror"))
    throw new Error("SVG is malformed.");
  const next = structuredClone(current);
  const imported: WhiteboardNode[] = [];
  const nativeGroups = [
    ...document.querySelectorAll<SVGGElement>("g[data-spectra-node]"),
  ];
  const elements: Element[] = nativeGroups.length
    ? nativeGroups
    : [...document.querySelectorAll("rect, circle, ellipse, text")];
  elements.slice(0, 2_000).forEach((element, index) => {
    const geometry =
      element.tagName.toLowerCase() === "g"
        ? (element.querySelector("rect, circle, ellipse, path") ?? element)
        : element;
    const box = svgBox(element, geometry);
    const exportedType = element.getAttribute("data-spectra-type");
    const type =
      exportedType === "note" ||
      exportedType === "card" ||
      exportedType === "text" ||
      exportedType === "shape"
        ? exportedType
        : geometry.tagName.toLowerCase() === "text"
          ? "text"
          : "shape";
    const { x, y } = box;
    const width = Math.max(40, box.width);
    const height = Math.max(32, box.height);
    const node = createWhiteboardNode(
      type,
      pageId,
      layerId,
      x,
      y,
      next.nodes.length + index + 1,
    );
    node.id = `svg-${crypto.randomUUID()}`;
    node.width = width;
    node.height = height;
    // Spectra's own export writes each line as its own tspan.
    const spans = [...element.querySelectorAll("tspan")];
    const text = spans.length ? spans.map((span) => span.textContent ?? "").join("\n") : (element.textContent ?? "");
    node.content = {
      text: text.trim().slice(0, 20_000),
      ...(type === "shape" ? { shape: element.getAttribute("data-spectra-shape") ?? (/^(circle|ellipse)$/i.test(geometry.tagName) ? "ellipse" : "rounded") } : {}),
    };
    const rotation = element.getAttribute("transform")?.match(/rotate\(\s*(-?[\d.]+)/)?.[1];
    if (rotation) node.rotation = finite(rotation, 0);
    node.style = {
      fill:
        geometry.getAttribute("fill") ||
        (type === "text" ? "transparent" : "var(--bg-elevated)"),
      stroke: geometry.getAttribute("stroke") || "#d5d7d2",
    };
    node.provenance = { source: "Sanitized SVG import", createdAt: Date.now() };
    imported.push(node);
  });
  if (!imported.length)
    throw new Error("No supported SVG shapes or text objects were found.");
  next.nodes.push(...imported);
  return {
    content: next,
    format: "svg" as const,
    importedNodes: imported.length,
    warnings: [
      "Supported SVG shapes and text became native objects; paths, gradients, masks, fonts, and connector semantics were not inferred.",
    ],
  };
}

export async function importWhiteboardFile(
  file: File,
  current: WhiteboardContent,
  pageId: string,
  layerId: string,
): Promise<WhiteboardImportResult> {
  if (file.size < 1 || file.size > 40 * 1024 * 1024)
    throw new Error("Board import must be between 1 byte and 40 MB.");
  const extension = file.name.split(".").at(-1)?.toLowerCase();
  const source = await file.text();
  if (extension === "json") {
    const parsed: unknown = JSON.parse(source);
    const record =
      parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    if (record.format !== "spectra-whiteboard" || record.version !== 1)
      throw new Error("This is not a supported Spectra whiteboard package.");
    const normalized = normalizeWhiteboardContent(record.content);
    return {
      content: normalized,
      format: "json",
      importedNodes: normalized.nodes.length,
      warnings: [],
    };
  }
  if (extension === "csv") return importCsv(source, current, pageId, layerId);
  if (extension === "svg") return importSvg(source, current, pageId, layerId);
  throw new Error(
    "Choose a Spectra board package, CSV sticky grid, or safe SVG.",
  );
}
