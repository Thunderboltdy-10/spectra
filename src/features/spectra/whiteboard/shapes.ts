/**
 * The shapes a board draws, as SVG paths in a box's own coordinates, shared by
 * the studio, the page thumbnails and the SVG export so a diamond is a diamond
 * everywhere it appears.
 */

export const SHAPE_KINDS = [
  "rectangle",
  "rounded",
  "ellipse",
  "diamond",
  "triangle",
  "hexagon",
  "star",
  "arrow",
] as const;
export type ShapeKind = (typeof SHAPE_KINDS)[number];

export const SHAPE_NAMES: Record<ShapeKind, string> = {
  rectangle: "Rectangle",
  rounded: "Rounded rectangle",
  ellipse: "Ellipse",
  diamond: "Diamond",
  triangle: "Triangle",
  hexagon: "Hexagon",
  star: "Star",
  arrow: "Arrow",
};

/** The size a shape is put down at when it is clicked rather than drawn. */
export const SHAPE_DEFAULT_SIZE: Record<ShapeKind, { width: number; height: number }> = {
  rectangle: { width: 200, height: 120 },
  rounded: { width: 200, height: 120 },
  ellipse: { width: 180, height: 120 },
  diamond: { width: 180, height: 140 },
  triangle: { width: 160, height: 140 },
  hexagon: { width: 180, height: 140 },
  star: { width: 150, height: 150 },
  arrow: { width: 200, height: 110 },
};

/** A stored shape name as one the board draws; older boards wrote `rounded-rectangle`. */
export function shapeKind(value: unknown): ShapeKind {
  if (value === "rounded-rectangle" || value === "roundedRectangle") return "rounded";
  if (value === "circle" || value === "oval") return "ellipse";
  if (value === "rect" || value === "square") return "rectangle";
  return (SHAPE_KINDS as readonly unknown[]).includes(value) ? (value as ShapeKind) : "rounded";
}

const round = (value: number) => Math.round(value * 100) / 100;
const polygon = (points: [number, number][]) =>
  `M${points.map(([x, y]) => `${round(x)} ${round(y)}`).join(" L")} Z`;

/**
 * The outline of a shape filling a `width` x `height` box, inset by `inset`
 * (half the stroke, so a thick outline stays inside the box).
 */
export function shapePath(kind: ShapeKind, width: number, height: number, inset = 0): string {
  const left = inset;
  const top = inset;
  const w = Math.max(1, width - inset * 2);
  const h = Math.max(1, height - inset * 2);
  const right = left + w;
  const bottom = top + h;
  const cx = left + w / 2;
  const cy = top + h / 2;
  switch (kind) {
    case "rectangle":
      return polygon([[left, top], [right, top], [right, bottom], [left, bottom]]);
    case "rounded": {
      const r = round(Math.min(16, w / 4, h / 4));
      return `M${round(left + r)} ${round(top)} H${round(right - r)} A${r} ${r} 0 0 1 ${round(right)} ${round(top + r)} V${round(bottom - r)} A${r} ${r} 0 0 1 ${round(right - r)} ${round(bottom)} H${round(left + r)} A${r} ${r} 0 0 1 ${round(left)} ${round(bottom - r)} V${round(top + r)} A${r} ${r} 0 0 1 ${round(left + r)} ${round(top)} Z`;
    }
    case "ellipse": {
      const rx = round(w / 2);
      const ry = round(h / 2);
      return `M${round(left)} ${round(cy)} A${rx} ${ry} 0 1 0 ${round(right)} ${round(cy)} A${rx} ${ry} 0 1 0 ${round(left)} ${round(cy)} Z`;
    }
    case "diamond":
      return polygon([[cx, top], [right, cy], [cx, bottom], [left, cy]]);
    case "triangle":
      return polygon([[cx, top], [right, bottom], [left, bottom]]);
    case "hexagon": {
      const side = Math.min(w / 4, h / 2);
      return polygon([[left + side, top], [right - side, top], [right, cy], [right - side, bottom], [left + side, bottom], [left, cy]]);
    }
    case "star": {
      const points: [number, number][] = [];
      for (let index = 0; index < 10; index += 1) {
        const angle = -Math.PI / 2 + (index * Math.PI) / 5;
        const reach = index % 2 === 0 ? 1 : 0.42;
        points.push([cx + Math.cos(angle) * (w / 2) * reach, cy + Math.sin(angle) * (h / 2) * reach + h * 0.03]);
      }
      return polygon(points);
    }
    case "arrow": {
      const head = Math.min(w * 0.4, h * 0.9);
      const shaft = h * 0.28;
      return polygon([
        [left, cy - shaft],
        [right - head, cy - shaft],
        [right - head, top],
        [right, cy],
        [right - head, bottom],
        [right - head, cy + shaft],
        [left, cy + shaft],
      ]);
    }
  }
}

/**
 * Where a shape's words sit inside its box, as fractions of each side: a
 * diamond or a star has far less room than its box suggests.
 */
export function shapeTextInset(kind: ShapeKind): { x: number; y: number } {
  switch (kind) {
    case "diamond":
      return { x: 0.22, y: 0.22 };
    case "triangle":
      return { x: 0.24, y: 0.4 };
    case "star":
      return { x: 0.3, y: 0.32 };
    case "ellipse":
      return { x: 0.14, y: 0.14 };
    case "hexagon":
      return { x: 0.16, y: 0.08 };
    case "arrow":
      return { x: 0.06, y: 0.24 };
    default:
      return { x: 0.06, y: 0.06 };
  }
}
