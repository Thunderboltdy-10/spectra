"use client";

import type {
  CollaborationCursor,
  CollaborationSelection,
} from "../collaboration/types";

const ANCHOR_SELECTOR = [
  "[data-block-id]",
  "[data-address]",
  "[data-region-id]",
  "[data-ai-region='true']",
  "[data-spectra-region]",
  "input, textarea, select, [contenteditable='true']",
].join(",");

function cssEscape(value: string) {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function")
    return CSS.escape(value);
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function offsetsWithin(rect: DOMRect, clientX: number, clientY: number) {
  if (!rect.width || !rect.height) return undefined;
  return {
    offsetX: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)),
    offsetY: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)),
  };
}

/**
 * Resolve the nearest semantic editor target under a pointer so collaborator
 * cursors can be anchored independently of pane size / scroll position.
 */
export function resolvePresenceAnchorFromPoint(
  root: HTMLElement,
  clientX: number,
  clientY: number,
): CollaborationCursor["anchor"] | undefined {
  const direct = document.elementFromPoint(clientX, clientY);
  if (!(direct instanceof Element) || !root.contains(direct)) return undefined;
  const target = direct.closest(ANCHOR_SELECTOR);
  if (!(target instanceof HTMLElement) || !root.contains(target))
    return undefined;
  const rect = target.getBoundingClientRect();
  const offsets = offsetsWithin(rect, clientX, clientY);
  const blockId = target.getAttribute("data-block-id");
  if (blockId)
    return {
      kind: "block",
      id: blockId,
      ...(offsets
        ? { offsetX: offsets.offsetX, offsetY: offsets.offsetY, offset: offsets.offsetX }
        : {}),
    };
  const address = target.getAttribute("data-address");
  if (address)
    return {
      kind: "address",
      id: address,
      ...(offsets
        ? { offsetX: offsets.offsetX, offsetY: offsets.offsetY, offset: offsets.offsetX }
        : {}),
    };
  const regionId =
    target.getAttribute("data-region-id") ||
    target.getAttribute("data-spectra-region");
  if (regionId)
    return {
      kind: "region",
      id: regionId,
      ...(offsets
        ? { offsetX: offsets.offsetX, offsetY: offsets.offsetY, offset: offsets.offsetX }
        : {}),
    };
  if (target.hasAttribute("data-ai-region")) {
    const labeled =
      target.getAttribute("data-block-id") ||
      target.getAttribute("data-address") ||
      target.getAttribute("data-region-id");
    if (labeled)
      return {
        kind: "block",
        id: labeled,
        ...(offsets
          ? {
              offsetX: offsets.offsetX,
              offsetY: offsets.offsetY,
              offset: offsets.offsetX,
            }
          : {}),
      };
  }
  if (
    target.matches("input, textarea, select, [contenteditable='true']") &&
    target.id
  )
    return {
      kind: "selector",
      id: `#${cssEscape(target.id)}`,
      ...(offsets
        ? { offsetX: offsets.offsetX, offsetY: offsets.offsetY, offset: offsets.offsetX }
        : {}),
    };
  return undefined;
}

export function selectionIsActive(
  selection: CollaborationSelection | null | undefined,
) {
  return Boolean(
    selection &&
      selection.kind === "text" &&
      !selection.collapsed &&
      selection.ranges.length > 0,
  );
}
