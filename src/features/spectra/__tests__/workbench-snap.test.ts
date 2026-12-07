import { describe, expect, it } from "vitest";
import {
  applySnapLayout,
  besideLayout,
  collectWorkbenchTabs,
  createAutomaticWorkbenchLayout,
  dockWorkbenchTab,
  dockWorkbenchTabAtEdge,
  evenWorkbenchSplit,
  insertWorkbenchTab,
  nearestSnapSide,
  SNAP_LAYOUTS,
  snapLayoutsFor,
  validateWorkbenchTree,
  type WorkbenchNode,
  type WorkbenchTab,
} from "../workbench/layout/split-tree";

/* Side by side as on a desktop: snap halves, snap layouts, even dividers. */

const tab = (id: string): WorkbenchTab => ({ id, title: id, minInlineSize: 320, preferredInlineSize: 640 });

/** The layout as nested text: [h a b] is a and b side by side, [v a b] one above the other. */
function shape(node: WorkbenchNode): string {
  if (node.type === "pane") return node.tabs.map((entry) => entry.id).join("+");
  return `[${node.direction === "horizontal" ? "h" : "v"} ${shape(node.first)} ${shape(node.second)}]`;
}

describe("snapping a tile", () => {
  it("to an edge of another tile takes that half of it", () => {
    const two = createAutomaticWorkbenchLayout([tab("a"), tab("b")])!;
    expect(shape(two)).toBe("[h a b]");
    const three = insertWorkbenchTab(two, tab("c"), "b", "bottom");
    expect(shape(three)).toBe("[h a [v b c]]");
    expect(shape(dockWorkbenchTab(three, "a", "c", "right"))).toBe("[v b [h c a]]");
    expect(shape(dockWorkbenchTab(three, "c", "a", "top"))).toBe("[h [v c a] b]");
    expect(validateWorkbenchTree(dockWorkbenchTab(three, "a", "c", "right"))).toEqual([]);
  });

  it("to an edge of the surface takes that half of everything", () => {
    const three = createAutomaticWorkbenchLayout([tab("a"), tab("b"), tab("c")])!;
    expect(shape(dockWorkbenchTabAtEdge(three, "c", "left"))).toBe("[h c [h a b]]");
    expect(shape(dockWorkbenchTabAtEdge(three, "a", "bottom"))).toBe("[v [v b c] a]");
  });

  it("from outside, beside the one open, starts side by side", () => {
    const one = createAutomaticWorkbenchLayout([tab("a")])!;
    expect(shape(insertWorkbenchTab(one, tab("b"), "a", "left"))).toBe("[h b a]");
    expect(shape(insertWorkbenchTab(null, tab("b"), null, "left"))).toBe("b");
    // Dropped again where it already is: one copy, in the new place.
    const moved = insertWorkbenchTab(insertWorkbenchTab(one, tab("b"), "a", "left"), tab("b"), "a", "right");
    expect(collectWorkbenchTabs(moved).map((entry) => entry.id)).toEqual(["a", "b"]);
  });

  it("goes to the edge the pointer is nearest", () => {
    const box = { left: 0, top: 0, width: 1000, height: 600 };
    expect(nearestSnapSide(50, 300, box)).toBe("left");
    expect(nearestSnapSide(980, 300, box)).toBe("right");
    expect(nearestSnapSide(500, 20, box)).toBe("top");
    expect(nearestSnapSide(500, 590, box)).toBe("bottom");
  });
});

describe("snap layouts", () => {
  it("are offered for exactly as many tiles as they hold, each box inside the square", () => {
    expect(snapLayoutsFor(2).map((layout) => layout.id)).toEqual(["halves", "wide-narrow", "rows"]);
    expect(snapLayoutsFor(5)).toEqual([]);
    for (const layout of SNAP_LAYOUTS) {
      expect(layout.boxes).toHaveLength(layout.slots);
      const area = layout.boxes.reduce((sum, box) => sum + box.w * box.h, 0);
      expect(area).toBeCloseTo(1, 5);
    }
  });

  it("put the chosen tile in its slot and the others in order", () => {
    const three = createAutomaticWorkbenchLayout([tab("a"), tab("b"), tab("c")])!;
    expect(shape(applySnapLayout(three, "thirds", 0, "c"))).toBe("[h c [h a b]]");
    expect(shape(applySnapLayout(three, "main-stack", 2, "a"))).toBe("[h b [v c a]]");
    const four = createAutomaticWorkbenchLayout([tab("a"), tab("b"), tab("c"), tab("d")])!;
    const grid = applySnapLayout(four, "grid", 3, "a");
    expect(shape(grid)).toBe("[h [v b d] [v c a]]");
    expect(validateWorkbenchTree(grid)).toEqual([]);
    // A layout for another number of tiles changes nothing.
    expect(applySnapLayout(three, "grid", 0, "a")).toBe(three);
  });
});

describe("a divider double-clicked", () => {
  it("evens its sides by the tiles each lays along it", () => {
    const thirds = applySnapLayout(createAutomaticWorkbenchLayout([tab("a"), tab("b"), tab("c")])!, "thirds", 0, "a");
    const root = thirds as Extract<WorkbenchNode, { type: "split" }>;
    const skewed = { ...root, ratio: 0.7 };
    expect((evenWorkbenchSplit(skewed, root.splitId) as typeof root).ratio).toBeCloseTo(1 / 3, 5);
    const halves = createAutomaticWorkbenchLayout([tab("a"), tab("b")])! as Extract<WorkbenchNode, { type: "split" }>;
    expect((evenWorkbenchSplit({ ...halves, ratio: 0.3 }, halves.splitId) as typeof halves).ratio).toBe(0.5);
  });
});

describe("works dropped beside the one open", () => {
  it("the first takes the side it was dropped on, the others stack along it, evenly", () => {
    const tabs = ["host", "a", "b", "c"].map(tab);
    const right = besideLayout(tabs, "host", "right", ["a", "b", "c"])!;
    expect(shape(right)).toBe("[h host [v a [v b c]]]");
    expect(validateWorkbenchTree(right)).toEqual([]);
    expect(right.type === "split" && right.ratio).toBe(0.5);
    expect(right.type === "split" && right.second.type === "split" && right.second.ratio).toBeCloseTo(1 / 3);
    expect(shape(besideLayout(tabs.slice(0, 2), "host", "left", ["a"])!)).toBe("[h a host]");
    expect(shape(besideLayout(tabs.slice(0, 3), "host", "top", ["a", "b"])!)).toBe("[v [h a b] host]");
    expect(besideLayout(tabs, "missing", "right", ["a"])).toBeNull();
  });
});
