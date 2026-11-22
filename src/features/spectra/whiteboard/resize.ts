/** The eight places a box can be pulled from, as compass points. */
export const BOX_HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const;
export type BoxHandle = (typeof BOX_HANDLES)[number];

export type Box = { x: number; y: number; width: number; height: number };

/** The screen-aligned bounds of a box rotated about its centre. */
export function rotatedBounds(box: Box, rotation: number): Box {
  if (!rotation) return box;
  const angle = rotation * Math.PI / 180;
  const cos = Math.abs(Math.cos(angle)), sin = Math.abs(Math.sin(angle));
  const width = box.width * cos + box.height * sin;
  const height = box.width * sin + box.height * cos;
  return { x: box.x + (box.width - width) / 2, y: box.y + (box.height - height) / 2, width, height };
}

export function isBoxHandle(value: unknown): value is BoxHandle {
  return typeof value === "string" && (BOX_HANDLES as readonly string[]).includes(value);
}

/**
 * The box after pulling one handle by (dx, dy) board px. The opposite edge or
 * corner stays put, a box never turns inside out, and with `keepAspect` a
 * corner keeps the starting proportions (an edge then drives the other side
 * from the middle, as in every drawing tool).
 */
export function resizeBox(
  start: Box,
  handle: BoxHandle,
  dx: number,
  dy: number,
  { minWidth = 24, minHeight = 24, keepAspect = false }: { minWidth?: number; minHeight?: number; keepAspect?: boolean } = {},
): Box {
  const west = handle.includes("w");
  const east = handle.includes("e");
  const north = handle.includes("n");
  const south = handle.includes("s");
  let width = start.width + (east ? dx : west ? -dx : 0);
  let height = start.height + (south ? dy : north ? -dy : 0);
  width = Math.max(minWidth, width);
  height = Math.max(minHeight, height);
  if (keepAspect && start.width > 0 && start.height > 0) {
    const ratio = start.width / start.height;
    const horizontal = east || west;
    const vertical = north || south;
    if (horizontal && vertical) {
      // The corner follows whichever side the pointer pulled further.
      if (width / start.width >= height / start.height) height = width / ratio;
      else width = height * ratio;
    } else if (horizontal) height = width / ratio;
    else width = height * ratio;
    if (width < minWidth) {
      width = minWidth;
      height = width / ratio;
    }
    if (height < minHeight) {
      height = minHeight;
      width = height * ratio;
    }
  }
  const horizontalOnly = !(north || south);
  const verticalOnly = !(east || west);
  const x = west ? start.x + start.width - width : verticalOnly && keepAspect ? start.x + (start.width - width) / 2 : start.x;
  const y = north ? start.y + start.height - height : horizontalOnly && keepAspect ? start.y + (start.height - height) / 2 : start.y;
  return { x, y, width, height };
}

/**
 * `resizeBox` for a box turned by `rotation` degrees about its centre. The
 * pointer's travel is read along the box's own sides, and the box is moved so
 * the handle opposite the one pulled stays where it was on screen.
 */
export function resizeRotatedBox(
  start: Box,
  rotation: number,
  handle: BoxHandle,
  dx: number,
  dy: number,
  options?: Parameters<typeof resizeBox>[4],
): Box {
  if (!rotation) return resizeBox(start, handle, dx, dy, options);
  const angle = (rotation * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const local = resizeBox({ x: 0, y: 0, width: start.width, height: start.height }, handle, dx * cos + dy * sin, -dx * sin + dy * cos, options);
  // The new centre, relative to the old one, in the box's own frame, then turned.
  const ox = local.x + local.width / 2 - start.width / 2;
  const oy = local.y + local.height / 2 - start.height / 2;
  const cx = start.x + start.width / 2 + ox * cos - oy * sin;
  const cy = start.y + start.height / 2 + ox * sin + oy * cos;
  return { x: cx - local.width / 2, y: cy - local.height / 2, width: local.width, height: local.height };
}

/** The resize cursor for a handle, turned with the object it belongs to. */
export function handleCursor(handle: BoxHandle, rotation = 0) {
  const cursors = ["ns-resize", "nesw-resize", "ew-resize", "nwse-resize"] as const;
  const base: Record<BoxHandle, number> = { n: 0, ne: 1, e: 2, se: 3, s: 0, sw: 1, w: 2, nw: 3 };
  const steps = Math.round((((rotation % 180) + 180) % 180) / 45);
  return cursors[(base[handle] + steps) % 4]!;
}
