// @vitest-environment node
import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { applyWhiteboardEdits, whiteboardFromSpec, whiteboardOutline } from "@/features/spectra/ai/harness/authoring/whiteboard";
import { normalizeWhiteboardContent } from "@/features/spectra/whiteboard/model";
import { renderBoardPicture } from "./board-render";

/*
 * A board drawn as the model sees it: notes, an arrow and hand-drawn ink,
 * the whole page and a part of it up close.
 */

function sampleBoard() {
  const base = whiteboardFromSpec({
    nodes: [
      { key: "a", text: "Photosynthesis", type: "note", color: "gold" },
      { key: "b", text: "Glucose and oxygen", type: "shape", shape: "ellipse" },
    ],
    edges: [{ from: "a", to: "b", label: "makes" }],
    layout: "flow-right",
  });
  const board = normalizeWhiteboardContent(base);
  const target = board.nodes.find((node) => JSON.stringify(node.content).includes("Photosynthesis"))!;
  return { content: applyWhiteboardEdits(base, [{ op: "mark", node: target.id, as: "circle", color: "red" }]), target };
}

const PNG = [0x89, 0x50, 0x4e, 0x47];

describe("board pictures", () => {
  it("draws the whole page, ink included", async () => {
    const { content } = sampleBoard();
    const board = normalizeWhiteboardContent(content);
    const pageId = board.pages[0]?.id ?? board.nodes[0]!.pageId!;
    const picture = await renderBoardPicture(content, { pageId });
    expect([...picture.bytes.slice(0, 4)]).toEqual(PNG);
    expect(picture.ink).toBeGreaterThan(0);
    expect(picture.shown).toBeGreaterThanOrEqual(3);
    expect(picture.whole).not.toBeNull();
    expect(picture.width).toBeLessThanOrEqual(1568);
    if (process.env.BOARD_RENDER_OUT) writeFileSync(process.env.BOARD_RENDER_OUT, picture.bytes);
  });

  it("zooms to a region at a larger scale", async () => {
    const { content, target } = sampleBoard();
    const board = normalizeWhiteboardContent(content);
    const pageId = board.pages[0]?.id ?? target.pageId!;
    const whole = await renderBoardPicture(content, { pageId });
    const close = await renderBoardPicture(content, {
      pageId,
      region: { x: target.x - 40, y: target.y - 40, width: target.width + 80, height: target.height + 80 },
    });
    expect(close.scale).toBeGreaterThan(whole.scale);
    expect(close.frame.x).toBe(target.x - 40);
    if (process.env.BOARD_RENDER_OUT) writeFileSync(process.env.BOARD_RENDER_OUT.replace(/\.png$/, "-close.png"), close.bytes);
  });

  it("names ink in the outline and points to view_board", () => {
    const { content } = sampleBoard();
    const outline = whiteboardOutline(content);
    expect(outline).toMatch(/\(ink\): \d+ pen stroke/);
    expect(outline).toMatch(/red/);
    expect(outline).toMatch(/view_board/);
  });
});
