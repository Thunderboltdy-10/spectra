import { describe, expect, it } from "vitest";
import { resolveArtifactWriteInput } from "../../../../operations/artifact-write-content";
import { whiteboardNodeText } from "../../../../whiteboard/model";
import {
  applyWhiteboardEdits,
  whiteboardFromSpec,
  whiteboardOutline,
  whiteboardProblems,
  whiteboardReadback,
} from "../whiteboard";
import { AuthoringError, sequentialIdFactory } from "../shared";

const waterCycle = {
  nodes: [
    { key: "evaporation", text: "Evaporation: the sun heats water into vapour", color: "cyan" as const },
    { key: "condensation", text: "Condensation: vapour cools into clouds" },
    { key: "precipitation", text: "Precipitation: rain, snow, hail" },
    { key: "collection", text: "Collection: rivers, lakes, oceans and groundwater" },
  ],
  edges: [
    { from: "evaporation", to: "condensation", label: "rises" },
    { from: "condensation", to: "precipitation" },
    { from: "precipitation", to: "collection" },
    { from: "collection", to: "evaporation" },
  ],
};

describe("whiteboard authoring", () => {
  it("adds nodes to the page just added, and sizes a heading to its longest word", () => {
    const board = whiteboardFromSpec(waterCycle, sequentialIdFactory());
    const next = applyWhiteboardEdits(board, [
      { op: "add_page", name: "Photosynthesis" },
      { op: "add_nodes", nodes: [{ key: "title", type: "text", text: "# Photosynthesis\nHow plants make food" }] },
      { op: "add_nodes", nodes: [{ key: "equation", type: "text", text: "CO2 + water → glucose" }] },
    ], sequentialIdFactory());
    const page = next.pages.find((entry) => entry.name === "Photosynthesis")!;
    const title = next.nodes.find((node) => node.id === "title")!;
    expect(title.pageId).toBe(page.id);
    expect(next.nodes.find((node) => node.id === "equation")!.pageId).toBe(page.id);
    // "Photosynthesis" at heading size needs more than the 320 default.
    expect(title.width).toBeGreaterThan(14 * 15 * 1.7);
  });

  it("puts a node added near another in clear space, past the writing beside it", () => {
    const ids = sequentialIdFactory();
    const start = whiteboardFromSpec({ nodes: [{ key: "poem", type: "text", text: "The poem" }, { key: "margin", type: "note", text: "Already here" }] }, ids);
    const poem = start.nodes.find((node) => node.id === "poem")!;
    const margin = start.nodes.find((node) => node.id === "margin")!;
    Object.assign(poem, { x: 0, y: 0, width: 400, height: 600 });
    Object.assign(margin, { x: 440, y: 20, width: 220, height: 160 });
    const board = applyWhiteboardEdits(start, [{ op: "add_nodes", near: "poem", nodes: [{ key: "added", type: "note", text: "On time and stillness" }] }], ids);
    const added = board.nodes.find((node) => node.id === "added")!;
    expect(added.y).toBe(0);
    expect(added.x).toBeGreaterThanOrEqual(margin.x + margin.width + 32);
  });

  it("moves objects together the way a drag does, and resizes one", () => {
    const ids = sequentialIdFactory();
    const start = whiteboardFromSpec({ nodes: [{ key: "a", type: "note", text: "A" }, { key: "b", type: "note", text: "B" }, { key: "c", type: "note", text: "C" }] }, ids);
    const [a, b, c] = ["a", "b", "c"].map((id) => start.nodes.find((node) => node.id === id)!);
    Object.assign(a!, { x: 0, y: 0, width: 200, height: 100 });
    Object.assign(b!, { x: 300, y: 50, width: 200, height: 100 });
    Object.assign(c!, { x: 0, y: 400, width: 200, height: 100 });
    const by = applyWhiteboardEdits(start, [{ op: "move", nodes: ["a", "b"], by: [40, 10] }], ids);
    expect(by.nodes.find((node) => node.id === "a")).toMatchObject({ x: 40, y: 10 });
    expect(by.nodes.find((node) => node.id === "b")).toMatchObject({ x: 340, y: 60 });
    const to = applyWhiteboardEdits(start, [{ op: "move", nodes: ["a", "b"], to: [1000, 1000] }], ids);
    expect(to.nodes.find((node) => node.id === "b")).toMatchObject({ x: 1300, y: 1050 });
    const near = applyWhiteboardEdits(start, [{ op: "move", nodes: ["c"], near: "b", size: 300 }], ids);
    const moved = near.nodes.find((node) => node.id === "c")!;
    expect(moved).toMatchObject({ width: 300, height: 150, y: 50 });
    expect(moved.x).toBeGreaterThanOrEqual(500 + 32);
    expect(() => applyWhiteboardEdits(start, [{ op: "move", nodes: ["a"] }], ids)).toThrow(/say where/);
    expect(() => applyWhiteboardEdits(start, [{ op: "move", nodes: ["a"], to: [1, 2], by: [1, 1] }], ids)).toThrow(/one of/);
  });

  it("reads a printout's words and marks one printed line where it is", () => {
    const ids = sequentialIdFactory();
    const start = whiteboardFromSpec({ nodes: [{ key: "sheet", type: "text", text: "Printout" }] }, ids);
    const sheet = start.nodes[0]!;
    Object.assign(sheet, { x: 100, y: 200, width: 400, height: 1000, content: {
      text: "", printoutFrame: [0, 0, 1, 0.5],
      printoutLines: [{ text: "First line here", box: [0.1, 0.1, 0.5, 0.05] }, { text: "There’s enough time", box: [0.1, 0.2, 0.4, 0.05] }],
    } });
    expect(whiteboardOutline(start)).toContain("There’s enough time");
    const board = applyWhiteboardEdits(start, [{ op: "mark", node: "sheet", as: "highlight", text: "There's enough time" }], ids);
    const ink = board.nodes.find((node) => node.type === "drawing")!;
    // The line sits 20% down the printout, which fills the top half of the note.
    expect(ink.y).toBeGreaterThan(200 + 0.2 * 500 - 30);
    expect(ink.y + ink.height).toBeLessThan(200 + 0.25 * 500 + 30);
    expect(ink.x).toBeGreaterThanOrEqual(100 + 0.1 * 400 - 20);
    expect(() => applyWhiteboardEdits(start, [{ op: "mark", node: "sheet", as: "circle", text: "not printed" }], ids)).toThrow(AuthoringError);
  });

  it("lays a cycle out as a ring with no overlaps", () => {
    const board = whiteboardFromSpec(waterCycle, sequentialIdFactory());
    expect(board.nodes.map((node) => node.id)).toEqual(["evaporation", "condensation", "precipitation", "collection"]);
    expect(board.edges).toHaveLength(4);
    expect(board.edges[0]).toMatchObject({ from: "evaporation", to: "condensation", label: "rises" });
    expect(whiteboardProblems(board)).toEqual([]);
    const xs = board.nodes.map((node) => node.x);
    const ys = board.nodes.map((node) => node.y);
    expect(new Set(xs).size + new Set(ys).size).toBeGreaterThan(4);
    expect(() => resolveArtifactWriteInput("whiteboard", null, { content: board }, "")).not.toThrow();
  });

  it("places a hub and its spokes as a mind map without overlaps", () => {
    const spokes = ["Roots", "Stem", "Leaves", "Flowers", "Seeds", "Fruit"];
    const board = whiteboardFromSpec(
      {
        nodes: [{ key: "plant", text: "Parts of a plant", type: "text" }, ...spokes.map((text) => ({ text, type: "note" as const }))],
        edges: spokes.map((text) => ({ from: "plant", to: text })),
      },
      sequentialIdFactory(),
    );
    expect(whiteboardProblems(board)).toEqual([]);
    expect(board.nodes).toHaveLength(7);
  });

  it("edits by key or text and keeps hand placement for new nodes", () => {
    const board = whiteboardFromSpec(waterCycle, sequentialIdFactory());
    const next = applyWhiteboardEdits(
      board,
      [
        { op: "update_node", node: "Precipitation: rain, snow, hail", text: "Precipitation: rain, snow, sleet, hail" },
        { op: "add_nodes", nodes: [{ key: "runoff", text: "Runoff" }] },
        { op: "connect", from: "precipitation", to: "runoff" },
      ],
      sequentialIdFactory(),
    );
    const evaporation = next.nodes.find((node) => node.id === "evaporation")!;
    expect(evaporation.x).toBe(board.nodes.find((node) => node.id === "evaporation")!.x);
    expect(whiteboardNodeText(next.nodes.find((node) => node.id === "precipitation")!)).toMatch(/sleet/);
    expect(next.edges.at(-1)).toMatchObject({ from: "precipitation", to: "runoff" });
    expect(whiteboardReadback(next, board)).toMatch(/Changed or new: precipitation: .*; runoff: Runoff/);
    expect(whiteboardOutline(next)).toMatch(/precipitation → runoff/);
  });

  it("is atomic and names the failing operation", () => {
    const board = whiteboardFromSpec(waterCycle, sequentialIdFactory());
    const before = JSON.stringify(board);
    expect(() =>
      applyWhiteboardEdits(board, [
        { op: "delete_nodes", nodes: ["runoff-missing"] },
      ]),
    ).toThrow(/Edit 1 \(delete_nodes\): node "runoff-missing" matches no node/);
    expect(() =>
      applyWhiteboardEdits(board, [
        { op: "update_node", node: "evaporation", text: "Changed" },
        { op: "add_nodes", nodes: [{ key: "evaporation", text: "Duplicate" }] },
      ]),
    ).toThrow(AuthoringError);
    expect(JSON.stringify(board)).toBe(before);
  });

  it("puts every label where the renderer reads it and rejects a node without text (LV-054)", () => {
    const board = whiteboardFromSpec(waterCycle, sequentialIdFactory());
    expect(board.nodes.map((node) => whiteboardNodeText(node))).toEqual(waterCycle.nodes.map((node) => node.text));
    expect(() => whiteboardFromSpec({ nodes: [{ key: "blank", text: "  " }] })).toThrow(/has no text/);
  });

  it("flags placeholder nodes", () => {
    const board = whiteboardFromSpec({ nodes: [{ text: "Add a thought", type: "note" }, { text: "Real idea" }] });
    expect(whiteboardProblems(board).join(" ")).toMatch(/empty or placeholder/);
  });
});
