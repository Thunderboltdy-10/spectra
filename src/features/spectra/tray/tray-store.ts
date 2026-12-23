import { create } from "zustand";
import type { TreeNode } from "../organization/tree-client";
import { TRAY_KINDS, trayItemOf, trayKey, type TrayItem } from "./tray-items";

export { trayItemOf, trayKey, type TrayItem, type TrayKind } from "./tray-items";

/*
 * The tray (docs/product/WORK.md, "Pick first, decide later"): what the person
 * is gathering, from anywhere, before saying what it is for. It stays through
 * folders, search, Home and a reload; only removing things or clearing it
 * empties it. Anything that picks puts things here, so there is one choice
 * and not one per page.
 */

export const TRAY_LIMIT = 200;
const KEY = "spectra.tray.v1";

type State = {
  items: TrayItem[];
  /** Something that could be gathered is being dragged: the tray shows itself as a place to drop. */
  dragging: boolean;
  /** The tray's own menu, asked for somewhere else: a right click on something picked. */
  menuAt: { x: number; y: number } | null;
};

function read(): TrayItem[] {
  if (typeof window === "undefined") return [];
  try {
    const kept: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? "[]");
    if (!Array.isArray(kept)) return [];
    return kept
      .filter((item): item is TrayItem => Boolean(item) && TRAY_KINDS.includes(item.kind) && typeof item.id === "string" && typeof item.title === "string")
      .map((item) => ({ ...item, key: trayKey(item.kind, item.id) }))
      .slice(0, TRAY_LIMIT);
  } catch {
    return [];
  }
}

export const useTray = create<State>()(() => ({ items: read(), dragging: false, menuAt: null }));

function write(items: TrayItem[]) {
  useTray.setState({ items });
  try {
    if (items.length) window.localStorage.setItem(KEY, JSON.stringify(items));
    else window.localStorage.removeItem(KEY);
  } catch {
    // Without storage the tray lasts as long as the page.
  }
}

// Another window of Spectra picking things: both show the same tray.
if (typeof window !== "undefined")
  window.addEventListener("storage", (event) => {
    if (event.key === KEY || event.key === null) useTray.setState({ items: read() });
  });

/** Puts things in the tray and answers how many were new. What is there already keeps its place in the row. */
export function addToTray(added: readonly (TrayItem | null)[]) {
  const now = useTray.getState().items;
  const next = new Map(now.map((item) => [item.key, item]));
  let fresh = 0;
  for (const item of added) {
    if (!item) continue;
    const held = next.get(item.key);
    if (!held && next.size >= TRAY_LIMIT) continue;
    if (!held) fresh += 1;
    next.set(item.key, held ? { ...held, ...item } : item);
  }
  write([...next.values()]);
  return fresh;
}

export function removeFromTray(keys: Iterable<string>) {
  const gone = new Set(keys);
  const now = useTray.getState().items;
  const next = now.filter((item) => !gone.has(item.key));
  if (next.length !== now.length) write(next);
}

/** Empties the tray and hands back what it held, for Undo. */
export function clearTray() {
  const held = useTray.getState().items;
  if (held.length) write([]);
  return held;
}

/** Another account's tray never shows (account-storage.ts). */
export const resetTray = () => useTray.setState({ items: [], dragging: false, menuAt: null });

/** Whether a row is in the tray: the row it was picked at, or any row of it when it was found by meaning. */
export function trayHolds(items: readonly TrayItem[]) {
  const rows = new Set(items.flatMap((item) => (item.nodeId ? [item.nodeId] : [])));
  const anywhere = new Set(items.flatMap((item) => (item.nodeId ? [] : [item.key])));
  return (node: TreeNode) => {
    if (rows.has(node.nodeId)) return true;
    if (!anywhere.size) return false;
    const item = trayItemOf(node);
    return Boolean(item && anywhere.has(item.key));
  };
}
