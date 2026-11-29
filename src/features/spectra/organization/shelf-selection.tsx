"use client";

import { createContext, useContext, type MouseEvent } from "react";
import type { TreeNode } from "./tree-client";

/*
 * Choosing several things on a shelf, the way a file explorer does: Ctrl (or
 * Cmd) adds or drops one, Shift takes everything between the last one chosen
 * and this one, in the order the shelf shows them. A plain click opens, as
 * always, and lets the selection go.
 */

export type ShelfSelection = {
  ids: ReadonlySet<string>;
  /** Every card drawn on the shelf, so a Shift range knows what lies between. */
  known: Map<string, TreeNode>;
  choose: (nodes: TreeNode[], mode: "toggle" | "range" | "clear", nodeId?: string) => void;
};

const ShelfSelectionContext = createContext<ShelfSelection | null>(null);
export const ShelfSelectionProvider = ShelfSelectionContext.Provider;

export function useShelfSelection() {
  return useContext(ShelfSelectionContext);
}

/** What a shelf card needs: whether it is chosen, and its click. */
export function useShelfSelect(node: TreeNode) {
  return shelfSelectFor(useShelfSelection(), node);
}

/** The same, for a card drawn by a plain function rather than a component. */
export function shelfSelectFor(selection: ShelfSelection | null, node: TreeNode) {
  selection?.known.set(node.nodeId, node);
  return {
    selected: Boolean(selection?.ids.has(node.nodeId)),
    attrs: { "data-shelf-select": node.nodeId },
    /** True when the click chose instead of opening. */
    click(event: MouseEvent<HTMLElement>) {
      if (!selection) return false;
      const toggle = event.ctrlKey || event.metaKey;
      if (!toggle && !event.shiftKey) {
        if (selection.ids.size) selection.choose([], "clear");
        return false;
      }
      event.preventDefault();
      event.stopPropagation();
      if (toggle) {
        selection.choose([node], "toggle", node.nodeId);
        return true;
      }
      // The shelf's own order, as drawn, from the last card chosen to this one.
      const scope = event.currentTarget.closest("[data-spectra-section]") ?? document;
      const order = [...scope.querySelectorAll<HTMLElement>("[data-shelf-select]")].map((element) => element.dataset.shelfSelect!);
      selection.choose(
        order.map((id) => selection.known.get(id)).filter((known): known is TreeNode => Boolean(known)),
        "range",
        node.nodeId,
      );
      return true;
    },
  };
}
