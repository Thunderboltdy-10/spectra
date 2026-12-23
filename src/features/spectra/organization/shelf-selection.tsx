"use client";

import { createContext, useContext, type MouseEvent } from "react";
import type { TreeNode } from "./tree-client";

/*
 * Picking several things on a shelf, the way a file explorer does: Ctrl (or
 * Cmd) adds or drops one, Shift takes everything between the last one picked
 * and this one, in the order the shelf shows them. What is picked goes in the
 * tray (tray/tray-store.ts), so a plain click opens and lets nothing go.
 */

export type ShelfSelection = {
  has: (node: TreeNode) => boolean;
  /** The card just made or asked for, which shows itself once. */
  foundId: string | null;
  /** Every card drawn on the shelf, so a Shift range knows what lies between and a drag what it carries. */
  known: Map<string, TreeNode>;
  choose: (order: TreeNode[], mode: "toggle" | "range", nodeId: string) => void;
};

const ShelfSelectionContext = createContext<ShelfSelection | null>(null);
export const ShelfSelectionProvider = ShelfSelectionContext.Provider;

export function useShelfSelection() {
  return useContext(ShelfSelectionContext);
}

/** What a shelf card needs: whether it is picked, and its click. */
export function useShelfSelect(node: TreeNode) {
  return shelfSelectFor(useShelfSelection(), node);
}

/** The same, for a card drawn by a plain function rather than a component. */
export function shelfSelectFor(selection: ShelfSelection | null, node: TreeNode) {
  selection?.known.set(node.nodeId, node);
  return {
    selected: Boolean(selection?.has(node)),
    attrs: { "data-shelf-select": node.nodeId, "data-found": selection?.foundId === node.nodeId || undefined },
    /** True when the click picked instead of opening. */
    click(event: MouseEvent<HTMLElement>) {
      const toggle = event.ctrlKey || event.metaKey;
      if (!selection || (!toggle && !event.shiftKey)) return false;
      event.preventDefault();
      event.stopPropagation();
      // The shelf's own order, as drawn, from the last card picked to this one.
      const scope = event.currentTarget.closest("[data-spectra-section]") ?? document;
      const order = [...scope.querySelectorAll<HTMLElement>("[data-shelf-select]")].map((element) => element.dataset.shelfSelect!);
      selection.choose(
        order.map((id) => selection.known.get(id)).filter((known): known is TreeNode => Boolean(known)),
        toggle ? "toggle" : "range",
        node.nodeId,
      );
      return true;
    },
  };
}
