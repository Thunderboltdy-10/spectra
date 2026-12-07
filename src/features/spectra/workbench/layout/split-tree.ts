export type WorkbenchTab = {
  id: string;
  title: string;
  minInlineSize: number;
  preferredInlineSize: number;
};

export type WorkbenchNode =
  | { type: "pane"; paneId: string; tabs: WorkbenchTab[]; activeTabId: string }
  | {
      type: "split";
      splitId: string;
      direction: "horizontal" | "vertical";
      ratio: number;
      first: WorkbenchNode;
      second: WorkbenchNode;
    };

const pane = (tab: WorkbenchTab): WorkbenchNode => ({
  type: "pane",
  paneId: `pane:${tab.id}`,
  tabs: [tab],
  activeTabId: tab.id,
});

const split = (
  splitId: string,
  direction: "horizontal" | "vertical",
  first: WorkbenchNode,
  second: WorkbenchNode,
  ratio = 0.5,
): WorkbenchNode => ({ type: "split", splitId, direction, ratio, first, second });

export function createAutomaticWorkbenchLayout(tabs: readonly WorkbenchTab[]): WorkbenchNode | null {
  const rows = tabs.slice(0, 4);
  if (!rows.length) return null;
  if (rows.length === 1) return pane(rows[0]!);
  if (rows.length === 2) return split("split:root", "horizontal", pane(rows[0]!), pane(rows[1]!));
  if (rows.length === 3)
    return split(
      "split:root",
      "horizontal",
      pane(rows[0]!),
      split("split:right", "vertical", pane(rows[1]!), pane(rows[2]!)),
      0.52,
    );
  return split(
    "split:root",
    "horizontal",
    split("split:left", "vertical", pane(rows[0]!), pane(rows[2]!)),
    split("split:right", "vertical", pane(rows[1]!), pane(rows[3]!)),
  );
}

export function collectWorkbenchTabs(node: WorkbenchNode): WorkbenchTab[] {
  return node.type === "pane"
    ? node.tabs
    : [...collectWorkbenchTabs(node.first), ...collectWorkbenchTabs(node.second)];
}

export function collectWorkbenchPaneIds(node: WorkbenchNode): string[] {
  return node.type === "pane"
    ? [node.paneId]
    : [...collectWorkbenchPaneIds(node.first), ...collectWorkbenchPaneIds(node.second)];
}

export function firstWorkbenchPaneId(node: WorkbenchNode): string {
  return node.type === "pane" ? node.paneId : firstWorkbenchPaneId(node.first);
}

export function minimumInlineSize(node: WorkbenchNode): number {
  if (node.type === "pane") return Math.max(...node.tabs.map((tab) => tab.minInlineSize), 0);
  const first = minimumInlineSize(node.first);
  const second = minimumInlineSize(node.second);
  return node.direction === "horizontal" ? first + second + 8 : Math.max(first, second);
}

export function enforceWorkbenchMinimums(node: WorkbenchNode, inlineSize: number): WorkbenchNode {
  if (node.type === "pane") return node;
  if (node.direction === "horizontal" && minimumInlineSize(node) > inlineSize) {
    const tabs = collectWorkbenchTabs(node);
    return {
      type: "pane",
      paneId: `pane:stack:${tabs.map((tab) => tab.id).join(":")}`,
      tabs,
      activeTabId: tabs[0]!.id,
    };
  }
  const firstSize = node.direction === "horizontal" ? inlineSize * node.ratio : inlineSize;
  const secondSize = node.direction === "horizontal" ? inlineSize * (1 - node.ratio) : inlineSize;
  return {
    ...node,
    first: enforceWorkbenchMinimums(node.first, firstSize),
    second: enforceWorkbenchMinimums(node.second, secondSize),
  };
}

export function setSplitRatio(node: WorkbenchNode, splitId: string, ratio: number): WorkbenchNode {
  if (node.type === "pane") return node;
  return {
    ...node,
    ratio: node.splitId === splitId ? Math.min(0.75, Math.max(0.25, ratio)) : node.ratio,
    first: setSplitRatio(node.first, splitId, ratio),
    second: setSplitRatio(node.second, splitId, ratio),
  };
}

export function activateWorkbenchTab(node: WorkbenchNode, paneId: string, tabId: string): WorkbenchNode {
  if (node.type === "pane")
    return node.paneId === paneId && node.tabs.some((tab) => tab.id === tabId)
      ? { ...node, activeTabId: tabId }
      : node;
  return {
    ...node,
    first: activateWorkbenchTab(node.first, paneId, tabId),
    second: activateWorkbenchTab(node.second, paneId, tabId),
  };
}

function replacePane(
  node: WorkbenchNode,
  paneId: string,
  replacement: WorkbenchNode,
): WorkbenchNode {
  if (node.type === "pane") return node.paneId === paneId ? replacement : node;
  return {
    ...node,
    first: replacePane(node.first, paneId, replacement),
    second: replacePane(node.second, paneId, replacement),
  };
}

export function addWorkbenchTab(
  node: WorkbenchNode | null,
  tab: WorkbenchTab,
  options: { paneId?: string; split?: "horizontal" | "vertical" } = {},
): WorkbenchNode {
  if (!node) return pane(tab);
  if (collectWorkbenchTabs(node).some((entry) => entry.id === tab.id)) return node;
  if (options.paneId) {
    const target = findPane(node, options.paneId);
    if (target) {
      if (!options.split) {
        return replacePane(node, target.paneId, {
          ...target,
          tabs: [...target.tabs, tab],
          activeTabId: tab.id,
        });
      }
      return replacePane(
        node,
        target.paneId,
        split(
          `split:${target.paneId}:${tab.id}`,
          options.split,
          target,
          pane(tab),
        ),
      );
    }
  }
  return createAutomaticWorkbenchLayout([...collectWorkbenchTabs(node), tab]) ?? node;
}

export function removeWorkbenchTab(
  node: WorkbenchNode,
  tabId: string,
): WorkbenchNode | null {
  if (node.type === "pane") {
    const tabs = node.tabs.filter((tab) => tab.id !== tabId);
    if (!tabs.length) return null;
    return {
      ...node,
      tabs,
      activeTabId:
        node.activeTabId === tabId ? tabs[0]!.id : node.activeTabId,
    };
  }
  const first = removeWorkbenchTab(node.first, tabId);
  const second = removeWorkbenchTab(node.second, tabId);
  if (!first) return second;
  if (!second) return first;
  return { ...node, first, second };
}

export function splitWorkbenchPane(
  node: WorkbenchNode,
  paneId: string,
  tabId: string,
  direction: "horizontal" | "vertical",
): WorkbenchNode {
  const target = findPane(node, paneId);
  const tab = target?.tabs.find((entry) => entry.id === tabId);
  if (!target || !tab || target.tabs.length < 2) return node;
  const remaining = removeWorkbenchTab(target, tabId);
  if (!remaining) return node;
  return replacePane(
    node,
    paneId,
    split(`split:${paneId}:${tabId}`, direction, remaining, pane(tab)),
  );
}

export function moveWorkbenchTab(
  node: WorkbenchNode,
  tabId: string,
  targetPaneId: string,
): WorkbenchNode {
  const tab = collectWorkbenchTabs(node).find((entry) => entry.id === tabId);
  const source = findPaneForTab(node, tabId);
  const target = findPane(node, targetPaneId);
  if (!tab || !source || !target || source.paneId === target.paneId) return node;
  const removed = removeWorkbenchTab(node, tabId);
  return removed ? addWorkbenchTab(removed, tab, { paneId: targetPaneId }) : node;
}

/** Trades the places of the panes holding two tabs; the sizes stay where they are. */
export function swapWorkbenchPanes(node: WorkbenchNode, firstTabId: string, secondTabId: string): WorkbenchNode {
  const first = findPaneForTab(node, firstTabId);
  const second = findPaneForTab(node, secondTabId);
  if (!first || !second || first === second) return node;
  const swap = (current: WorkbenchNode): WorkbenchNode =>
    current.type === "pane"
      ? current === first
        ? second
        : current === second
          ? first
          : current
      : { ...current, first: swap(current.first), second: swap(current.second) };
  return swap(node);
}

export function rebalanceWorkbenchTree(node: WorkbenchNode): WorkbenchNode {
  if (node.type === "pane") return node;
  const first = rebalanceWorkbenchTree(node.first);
  const second = rebalanceWorkbenchTree(node.second);
  const firstWeight = Math.max(1, collectWorkbenchTabs(first).length);
  const secondWeight = Math.max(1, collectWorkbenchTabs(second).length);
  const ratio = Math.min(0.75, Math.max(0.25, firstWeight / (firstWeight + secondWeight)));
  return { ...node, ratio, first, second };
}

export function focusWorkbenchPane(
  node: WorkbenchNode,
  paneId: string,
): WorkbenchNode | null {
  const target = findPane(node, paneId);
  return target ? { ...target } : null;
}

function findPane(node: WorkbenchNode, paneId: string): Extract<WorkbenchNode, { type: "pane" }> | null {
  if (node.type === "pane") return node.paneId === paneId ? node : null;
  return findPane(node.first, paneId) ?? findPane(node.second, paneId);
}

function findPaneForTab(node: WorkbenchNode, tabId: string): Extract<WorkbenchNode, { type: "pane" }> | null {
  if (node.type === "pane") return node.tabs.some((tab) => tab.id === tabId) ? node : null;
  return findPaneForTab(node.first, tabId) ?? findPaneForTab(node.second, tabId);
}

export function validateWorkbenchTree(node: WorkbenchNode): string[] {
  const issues: string[] = [];
  const ids = new Set<string>();
  function visit(current: WorkbenchNode) {
    if (current.type === "split") {
      if (current.ratio < 0.25 || current.ratio > 0.75) issues.push(`invalid ratio:${current.splitId}`);
      visit(current.first);
      visit(current.second);
      return;
    }
    if (!current.tabs.length) issues.push(`empty pane:${current.paneId}`);
    if (!current.tabs.some((tab) => tab.id === current.activeTabId)) issues.push(`inactive pane:${current.paneId}`);
    for (const tab of current.tabs) {
      if (ids.has(tab.id)) issues.push(`duplicate tab:${tab.id}`);
      ids.add(tab.id);
    }
  }
  visit(node);
  return issues;
}

/*
 * Snapping, as on a desktop (LIBRARY.md, "Side by side"). A tile dragged to an
 * edge of another takes that half of it; to an edge of the whole surface, that
 * half of everything. A snap layout puts one tile in a slot and the rest fill
 * the other slots in their order. A divider double-clicked evens its sides.
 */

export type SnapSide = "left" | "right" | "top" | "bottom";

const sideDirection = (side: SnapSide): "horizontal" | "vertical" =>
  side === "left" || side === "right" ? "horizontal" : "vertical";

/** The half a snap side gives, with the tile placed first or second. */
function besides(splitId: string, side: SnapSide, placed: WorkbenchNode, other: WorkbenchNode): WorkbenchNode {
  const direction = sideDirection(side);
  return side === "left" || side === "top" ? split(splitId, direction, placed, other) : split(splitId, direction, other, placed);
}

/** Which edge of a box a point is nearest to: where a snap there would put the tile. */
export function nearestSnapSide(x: number, y: number, box: { left: number; top: number; width: number; height: number }): SnapSide {
  const fromLeft = (x - box.left) / Math.max(1, box.width);
  const fromTop = (y - box.top) / Math.max(1, box.height);
  const distances: Array<[SnapSide, number]> = [
    ["left", fromLeft],
    ["right", 1 - fromLeft],
    ["top", fromTop],
    ["bottom", 1 - fromTop],
  ];
  return distances.reduce((best, entry) => (entry[1] < best[1] ? entry : best))[0];
}

/** A tile already laid out, moved to one side of another tile. */
export function dockWorkbenchTab(node: WorkbenchNode, tabId: string, targetTabId: string, side: SnapSide): WorkbenchNode {
  if (tabId === targetTabId) return node;
  const tab = collectWorkbenchTabs(node).find((entry) => entry.id === tabId);
  if (!tab || !findPaneForTab(node, targetTabId)) return node;
  const removed = removeWorkbenchTab(node, tabId);
  if (!removed) return node;
  return insertWorkbenchTab(removed, tab, targetTabId, side);
}

/** A tile already laid out, moved to one half of the whole surface. */
export function dockWorkbenchTabAtEdge(node: WorkbenchNode, tabId: string, side: SnapSide): WorkbenchNode {
  const tab = collectWorkbenchTabs(node).find((entry) => entry.id === tabId);
  if (!tab) return node;
  const removed = removeWorkbenchTab(node, tabId);
  if (!removed) return node;
  return insertWorkbenchTab(removed, tab, null, side);
}

/** A tile placed beside another (or beside everything, with no target), taking that half. */
export function insertWorkbenchTab(node: WorkbenchNode | null, tab: WorkbenchTab, targetTabId: string | null, side: SnapSide): WorkbenchNode {
  if (!node) return pane(tab);
  const without = collectWorkbenchTabs(node).some((entry) => entry.id === tab.id) ? removeWorkbenchTab(node, tab.id) : node;
  if (!without) return pane(tab);
  const target = targetTabId ? findPaneForTab(without, targetTabId) : null;
  if (!target) return besides(`split:edge:${side}:${tab.id}`, side, pane(tab), without);
  // A pane holding several tabs gives the snapped one its own pane beside the target, the rest stay.
  return replacePane(without, target.paneId, besides(`split:${target.paneId}:${side}:${tab.id}`, side, pane(tab), target));
}

/**
 * Works dropped beside one that is open, as on a desktop: the first takes
 * the side it was dropped on, the others stack along it, and every divider
 * shares its room evenly.
 */
export function besideLayout(tabs: readonly WorkbenchTab[], hostId: string, side: SnapSide, workIds: readonly string[]): WorkbenchNode | null {
  const byId = new Map(tabs.map((tab) => [tab.id, tab]));
  const host = byId.get(hostId);
  if (!host) return null;
  const along: SnapSide = side === "left" || side === "right" ? "bottom" : "right";
  let node: WorkbenchNode = pane(host);
  let previous: string | null = null;
  for (const id of workIds) {
    const tab = byId.get(id);
    if (!tab || id === hostId) continue;
    node = insertWorkbenchTab(node, tab, previous ?? hostId, previous ? along : side);
    previous = id;
  }
  // Anything else already on the surface goes after, at the far edge.
  for (const tab of tabs) if (!collectWorkbenchTabs(node).some((entry) => entry.id === tab.id)) node = insertWorkbenchTab(node, tab, null, along === "bottom" ? "right" : "bottom");
  return evenAll(node);
}

function evenAll(node: WorkbenchNode): WorkbenchNode {
  if (node.type === "pane") return node;
  return evenWorkbenchSplit({ ...node, first: evenAll(node.first), second: evenAll(node.second) }, node.splitId);
}

/** How many tiles a subtree lays along a direction: what an even divider shares by. */
function spanAlong(node: WorkbenchNode, direction: "horizontal" | "vertical"): number {
  if (node.type === "pane") return 1;
  return node.direction === direction ? spanAlong(node.first, direction) + spanAlong(node.second, direction) : Math.max(spanAlong(node.first, direction), spanAlong(node.second, direction));
}

/** A divider double-clicked: its sides even out, by how many tiles each lays along it. */
export function evenWorkbenchSplit(node: WorkbenchNode, splitId: string): WorkbenchNode {
  if (node.type === "pane") return node;
  if (node.splitId === splitId) {
    const first = spanAlong(node.first, node.direction);
    const second = spanAlong(node.second, node.direction);
    return { ...node, ratio: Math.min(0.75, Math.max(0.25, first / (first + second))) };
  }
  return { ...node, first: evenWorkbenchSplit(node.first, splitId), second: evenWorkbenchSplit(node.second, splitId) };
}

type SlotShape = { slot: number } | { dir: "horizontal" | "vertical"; ratio?: number; first: SlotShape; second: SlotShape };

export type SnapLayout = {
  id: string;
  /** Said to a screen reader and on hover. */
  label: string;
  slots: number;
  shape: SlotShape;
  /** Each slot's box on a 0–1 square, for drawing the layout's picture. */
  boxes: Array<{ x: number; y: number; w: number; h: number }>;
};

const third = 1 / 3;

/** The layouts offered, as on a desktop: from two side by side to a grid of four. */
export const SNAP_LAYOUTS: readonly SnapLayout[] = [
  {
    id: "halves", label: "Two side by side", slots: 2,
    shape: { dir: "horizontal", first: { slot: 0 }, second: { slot: 1 } },
    boxes: [{ x: 0, y: 0, w: 0.5, h: 1 }, { x: 0.5, y: 0, w: 0.5, h: 1 }],
  },
  {
    id: "wide-narrow", label: "One wide, one narrow", slots: 2,
    shape: { dir: "horizontal", ratio: 2 / 3, first: { slot: 0 }, second: { slot: 1 } },
    boxes: [{ x: 0, y: 0, w: 2 / 3, h: 1 }, { x: 2 / 3, y: 0, w: third, h: 1 }],
  },
  {
    id: "rows", label: "One above the other", slots: 2,
    shape: { dir: "vertical", first: { slot: 0 }, second: { slot: 1 } },
    boxes: [{ x: 0, y: 0, w: 1, h: 0.5 }, { x: 0, y: 0.5, w: 1, h: 0.5 }],
  },
  {
    id: "thirds", label: "Three side by side", slots: 3,
    shape: { dir: "horizontal", ratio: third, first: { slot: 0 }, second: { dir: "horizontal", first: { slot: 1 }, second: { slot: 2 } } },
    boxes: [{ x: 0, y: 0, w: third, h: 1 }, { x: third, y: 0, w: third, h: 1 }, { x: 2 * third, y: 0, w: third, h: 1 }],
  },
  {
    id: "main-stack", label: "One large, two stacked", slots: 3,
    shape: { dir: "horizontal", first: { slot: 0 }, second: { dir: "vertical", first: { slot: 1 }, second: { slot: 2 } } },
    boxes: [{ x: 0, y: 0, w: 0.5, h: 1 }, { x: 0.5, y: 0, w: 0.5, h: 0.5 }, { x: 0.5, y: 0.5, w: 0.5, h: 0.5 }],
  },
  {
    id: "stack-main", label: "Two stacked, one large", slots: 3,
    shape: { dir: "horizontal", first: { dir: "vertical", first: { slot: 0 }, second: { slot: 1 } }, second: { slot: 2 } },
    boxes: [{ x: 0, y: 0, w: 0.5, h: 0.5 }, { x: 0, y: 0.5, w: 0.5, h: 0.5 }, { x: 0.5, y: 0, w: 0.5, h: 1 }],
  },
  {
    id: "grid", label: "Grid of four", slots: 4,
    shape: {
      dir: "horizontal",
      first: { dir: "vertical", first: { slot: 0 }, second: { slot: 2 } },
      second: { dir: "vertical", first: { slot: 1 }, second: { slot: 3 } },
    },
    boxes: [{ x: 0, y: 0, w: 0.5, h: 0.5 }, { x: 0.5, y: 0, w: 0.5, h: 0.5 }, { x: 0, y: 0.5, w: 0.5, h: 0.5 }, { x: 0.5, y: 0.5, w: 0.5, h: 0.5 }],
  },
  {
    id: "main-three", label: "One large, three stacked", slots: 4,
    shape: {
      dir: "horizontal", ratio: 0.6,
      first: { slot: 0 },
      second: { dir: "vertical", ratio: third, first: { slot: 1 }, second: { dir: "vertical", first: { slot: 2 }, second: { slot: 3 } } },
    },
    boxes: [{ x: 0, y: 0, w: 0.6, h: 1 }, { x: 0.6, y: 0, w: 0.4, h: third }, { x: 0.6, y: third, w: 0.4, h: third }, { x: 0.6, y: 2 * third, w: 0.4, h: third }],
  },
];

/** The tiles as a reader meets them: row by row from the top, left to right. */
function readingOrder(node: WorkbenchNode): WorkbenchTab[] {
  const placed: Array<{ tab: WorkbenchTab; x: number; y: number }> = [];
  const visit = (current: WorkbenchNode, x: number, y: number, w: number, h: number) => {
    if (current.type === "pane") {
      for (const entry of current.tabs) placed.push({ tab: entry, x, y });
      return;
    }
    if (current.direction === "horizontal") {
      visit(current.first, x, y, w * current.ratio, h);
      visit(current.second, x + w * current.ratio, y, w * (1 - current.ratio), h);
    } else {
      visit(current.first, x, y, w, h * current.ratio);
      visit(current.second, x, y + h * current.ratio, w, h * (1 - current.ratio));
    }
  };
  visit(node, 0, 0, 1, 1);
  return placed.sort((a, b) => Math.round(a.y * 1000) - Math.round(b.y * 1000) || a.x - b.x).map((entry) => entry.tab);
}

/** The layouts that hold exactly this many tiles. */
export function snapLayoutsFor(count: number): SnapLayout[] {
  return SNAP_LAYOUTS.filter((layout) => layout.slots === count);
}

/**
 * One tile put in a slot of a layout; the others fill the remaining slots in
 * the order they are laid out now.
 */
export function applySnapLayout(node: WorkbenchNode, layoutId: string, slot: number, tabId: string): WorkbenchNode {
  const layout = SNAP_LAYOUTS.find((entry) => entry.id === layoutId);
  const tabs = readingOrder(node);
  const tab = tabs.find((entry) => entry.id === tabId);
  if (!layout || !tab || tabs.length !== layout.slots || slot < 0 || slot >= layout.slots) return node;
  const rest = tabs.filter((entry) => entry.id !== tabId);
  const order: WorkbenchTab[] = [];
  for (let index = 0; index < layout.slots; index += 1) order.push(index === slot ? tab : rest.shift()!);
  let splits = 0;
  const build = (shape: SlotShape): WorkbenchNode => {
    if ("slot" in shape) return pane(order[shape.slot]!);
    splits += 1;
    return split(`split:${layout.id}:${splits}`, shape.dir, build(shape.first), build(shape.second), shape.ratio ?? 0.5);
  };
  return build(layout.shape);
}
