import { describe, expect, it } from "vitest";
import { normalizeWhiteboardContent, type WhiteboardContent } from "../../../../whiteboard/model";
import { inkContent } from "../../../../whiteboard/ink";
import { placedStrokes } from "../../../../whiteboard/ink-edit";
import { applyWhiteboardEdits, whiteboardOutline, whiteboardReadback } from "../whiteboard";
import { pathPolylines } from "../whiteboard-ink";
import { sequentialIdFactory } from "../shared";
import { authorEdit } from "../index";

/** A two-page notebook: the first page can be written, its subpage only read. */
function notebook(): WhiteboardContent {
  return normalizeWhiteboardContent({
    viewport: { x: 0, y: 0, zoom: 1, pageId: "pg_a" },
    pages: [
      { id: "pg_a", name: "Lecture 4" },
      { id: "pg_b", name: "Shared handout", level: 2 },
    ],
    layers: [
      { id: "ly_a", pageId: "pg_a", name: "OneNote", visible: true, locked: false, origin: "native" },
      { id: "ly_b", pageId: "pg_b", name: "OneNote", visible: true, locked: true, origin: "native" },
      { id: "ly_b_mine", pageId: "pg_b", name: "My notes", visible: true, locked: false },
    ],
    nodes: [
      {
        id: "on_1", type: "text", pageId: "pg_a", layerId: "ly_a", x: 48, y: 96, width: 600, height: 80, rotation: 0, zIndex: 1,
        content: { text: "Photosynthesis turns light into sugar" }, provenance: { source: "onenote", sourceId: "o1" },
      },
      {
        id: "on_2", type: "text", pageId: "pg_b", layerId: "ly_b", x: 48, y: 96, width: 500, height: 60, rotation: 0, zIndex: 1,
        content: { text: "Chlorophyll absorbs red and blue light" }, provenance: { source: "onenote", sourceId: "o2" },
      },
    ],
    edges: [],
    zOrder: ["on_1", "on_2"],
  });
}

describe("whiteboard authoring on notebook pages", () => {
  it("keeps the newly added page across individually applied authoring operations", () => {
    const result = authorEdit("whiteboard", notebook(), [
      { op: "add_page", name: "Worked example" },
      { op: "update_node", node: "missing", text: "ignored" },
      { op: "add_nodes", nodes: [{ key: "answer", type: "text", text: "Answer" }] },
      { op: "draw", paths: ["M 0 0 L 10 10"] },
    ], { timeZone: "Europe/Madrid", ids: sequentialIdFactory() });
    const content = normalizeWhiteboardContent(result.content);
    const page = content.pages.find((candidate) => candidate.name === "Worked example");
    expect(result.failures).toHaveLength(1);
    expect(content.nodes.find((node) => node.id === "answer")?.pageId).toBe(page?.id);
    expect(content.nodes.find((node) => node.type === "drawing")?.pageId).toBe(page?.id);
  });
  it("writes under the last line of a notebook page, on a layer that can be written", () => {
    const next = applyWhiteboardEdits(notebook(), [
      { op: "add_nodes", page: 1, nodes: [{ key: "summary", text: "Light reactions happen in the thylakoids", type: "text" }] },
      { op: "add_nodes", page: "Shared handout", nodes: [{ key: "question", text: "Why not green?", type: "note" }] },
    ], sequentialIdFactory());
    const summary = next.nodes.find((node) => node.id === "summary")!;
    expect(summary).toMatchObject({ pageId: "pg_a", layerId: "ly_a", x: 48 });
    expect(summary.y).toBeGreaterThanOrEqual(96 + 80 + 32);
    const question = next.nodes.find((node) => node.id === "question")!;
    expect(question).toMatchObject({ pageId: "pg_b", layerId: "ly_b_mine" });
    // Nothing that was there moved.
    expect(next.nodes.find((node) => node.id === "on_1")).toMatchObject({ x: 48, y: 96 });
  });

  it("refuses to change what a read-only notebook holds, and says how to annotate it instead", () => {
    expect(() => applyWhiteboardEdits(notebook(), [{ op: "update_node", node: "on_2", text: "Changed" }])).toThrow(/read-only.*mark it with ink/);
    expect(() => applyWhiteboardEdits(notebook(), [{ op: "delete_nodes", nodes: ["on_2"] }])).toThrow(/read-only/);
    expect(() => applyWhiteboardEdits(notebook(), [{ op: "replace", find: "Chlorophyll", replace: "X" }])).toThrow(/Chlorophyll/);
    expect(() => applyWhiteboardEdits(notebook(), [{ op: "relayout", page: 1 }])).toThrow(/keeps its own layout/);
    expect(() => applyWhiteboardEdits(notebook(), [{ op: "delete_page", page: 1 }])).toThrow(/notebook page itself/);
  });

  it("protects a read-only subpage even if it contains no native objects", () => {
    const board = notebook();
    board.nodes = board.nodes.filter((node) => node.pageId !== "pg_b");
    expect(() => applyWhiteboardEdits(board, [{ op: "delete_page", page: 2 }])).toThrow(/read-only notebook/);
  });

  it("marks with ink in its own drawing, on the page's writable layer", () => {
    const next = applyWhiteboardEdits(notebook(), [
      { op: "mark", node: "on_2", as: "circle" },
      { op: "mark", node: "on_1", as: "highlight" },
      { op: "mark", node: "on_1", as: "tick", color: "green" },
    ], sequentialIdFactory());
    const drawings = next.nodes.filter((node) => node.type === "drawing");
    expect(drawings).toHaveLength(3);
    const circle = drawings.find((node) => node.pageId === "pg_b")!;
    expect(circle.layerId).toBe("ly_b_mine");
    expect(circle.x).toBeLessThan(48);
    expect(circle.x + circle.width).toBeGreaterThan(548);
    const defaultMarkRed = "#c23b3b";
    expect(inkContent(circle.content).strokes[0]).toMatchObject({ tool: "pen", color: defaultMarkRed });
    const highlight = drawings.find((node) => inkContent(node.content).strokes[0]!.tool === "highlighter")!;
    expect(inkContent(highlight.content).strokes.length).toBeGreaterThanOrEqual(3);
    expect(() => applyWhiteboardEdits(notebook(), [{ op: "mark", node: "on_1", as: "highlight", color: "red" }])).toThrow(/yellow, green, blue or pink/);
    expect(whiteboardReadback(next, notebook())).toMatch(/ink, 1 pen stroke/);
  });

  it("draws arrows between items and sketches from SVG paths", () => {
    const next = applyWhiteboardEdits(notebook(), [
      { op: "add_nodes", page: 1, nodes: [{ key: "sugar", text: "Glucose", type: "text" }] },
      { op: "mark", node: "on_1", as: "arrow", to: "sugar" },
      { op: "draw", page: 1, paths: ["M0 100 C 30 0, 70 0, 100 100", "m 0 50 h 100"], size: 200, label: "A light curve" },
    ], sequentialIdFactory());
    const drawings = next.nodes.filter((node) => node.type === "drawing");
    expect(drawings).toHaveLength(2);
    const arrow = inkContent(drawings[0]!.content);
    expect(arrow.strokes).toHaveLength(2);
    const sketch = drawings[1]!;
    expect(sketch.semanticLabel).toBe("A light curve");
    expect(Math.round(sketch.width)).toBeGreaterThanOrEqual(195);
    expect(inkContent(sketch.content).strokes).toHaveLength(2);
    expect(() => applyWhiteboardEdits(notebook(), [{ op: "mark", node: "on_1", as: "arrow", to: "on_2" }])).toThrow(/different pages/);
  });

  it("parses the SVG path commands a sketch needs and refuses arcs by name", () => {
    const [curve, line] = pathPolylines(["M0 0 Q 50 50 100 0 T 200 0", "M 10 10 l 10 0 v 10 z"], "draw");
    expect(curve!.at(-1)).toEqual([200, 0]);
    expect(line).toEqual([[10, 10], [20, 10], [20, 20], [10, 10]]);
    expect(() => pathPolylines(["M0 0 A 10 10 0 0 1 20 0"], "draw")).toThrow(/arc/);
    expect(() => pathPolylines(["L 10 10"], "draw")).toThrow(/start with M/);
  });

  it("samples both sides of an SVG corner in final board coordinates", () => {
    const next = applyWhiteboardEdits(notebook(), [
      { op: "draw", page: 1, paths: ["M200 250 H300 V350", "M190 240 H300"], coordinates: "board" },
    ], sequentialIdFactory());
    const [corner, line] = placedStrokes(next.nodes.find((node) => node.type === "drawing")!);
    expect([...corner!.points.x]).toEqual([200, 299.5, 300, 300, 300]);
    expect([...corner!.points.y]).toEqual([250, 250, 250, 250.5, 350]);
    expect([...line!.points.x]).toEqual([190, 300]);
  });

  it("adds subpages to a notebook and reads the board page by page", () => {
    const next = applyWhiteboardEdits(notebook(), [
      { op: "add_page", name: "Practice questions", after: 1 },
      { op: "add_nodes", page: "Practice questions", nodes: [{ text: "What does chlorophyll absorb?", type: "text" }] },
      { op: "rename_page", page: 1, name: "Lecture 4: Photosynthesis" },
    ], sequentialIdFactory());
    expect(next.pages.map((page) => [page.name, page.level])).toEqual([
      ["Lecture 4: Photosynthesis", undefined],
      ["Practice questions", 2],
      ["Shared handout", 2],
    ]);
    expect(() => applyWhiteboardEdits(notebook(), [{ op: "rename_page", page: 2, name: "Mine now" }])).toThrow(/can only be read/);
    const outline = whiteboardOutline(next);
    expect(outline).toMatch(/Page 1: "Lecture 4: Photosynthesis"/);
    expect(outline).toMatch(/Page 3: "Shared handout" \(subpage\) \(read-only notebook\)/);
    expect(outline).toMatch(/on_2 \(text read-only\)/);
  });
});
