// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { buildWhiteboardSvg, importWhiteboardFile } from "../whiteboard/io";
import { createWhiteboardNode, normalizeWhiteboardContent } from "../whiteboard/model";

const empty = () => normalizeWhiteboardContent({});

describe("whiteboard files", () => {
  it("brings a shape from Spectra's own SVG back where it was, as the same shape", async () => {
    const board = empty();
    const pageId = board.viewport.pageId;
    const layerId = board.layers[0]!.id;
    const circle = createWhiteboardNode("shape", pageId, layerId, 400, 300, 1);
    circle.width = 160;
    circle.height = 160;
    circle.content = { text: "Cell", shape: "ellipse" };
    const note = createWhiteboardNode("note", pageId, layerId, 700, 120, 2);
    note.content = { text: "First\nSecond" };
    board.nodes.push(circle, note);
    const svg = buildWhiteboardSvg(board);
    const result = await importWhiteboardFile(new File([svg], "board.svg"), empty(), pageId, layerId);
    const [shape, sticky] = result.content.nodes.slice(-2);
    expect(shape).toMatchObject({ type: "shape", x: 400, y: 300, width: 160, height: 160 });
    expect((shape!.content as { shape?: string }).shape).toBe("ellipse");
    expect(sticky).toMatchObject({ type: "note", x: 700, y: 120 });
    expect((sticky!.content as { text: string }).text).toBe("First\nSecond");
  });

  it("places a plain circle by its centre", async () => {
    const board = empty();
    const svg = `<svg xmlns="http://www.w3.org/2000/svg"><circle cx="200" cy="150" r="50"/></svg>`;
    const result = await importWhiteboardFile(new File([svg], "c.svg"), board, board.viewport.pageId, board.layers[0]!.id);
    expect(result.content.nodes.at(-1)).toMatchObject({ x: 150, y: 100, width: 100, height: 100 });
  });

  it("says when a CSV had more rows than the board takes", async () => {
    const board = empty();
    const csv = Array.from({ length: 503 }, (_, row) => `r${row}`).join("\n");
    const result = await importWhiteboardFile(new File([csv], "grid.csv"), board, board.viewport.pageId, board.layers[0]!.id);
    expect(result.importedNodes).toBe(500);
    expect(result.warnings.join(" ")).toMatch(/3 more rows were left out/);
  });
});
