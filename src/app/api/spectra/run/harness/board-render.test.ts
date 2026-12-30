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

  it("ends when asked for a part far outside the board", async () => {
    const { content } = sampleBoard();
    const pageId = normalizeWhiteboardContent(content).pages[0]!.id;
    const far = await renderBoardPicture(content, { pageId, region: { x: 1e20, y: -1e20, width: 300, height: 200 } });
    expect([...far.bytes.slice(0, 4)]).toEqual(PNG);
  }, 10_000);

  it("draws a picture of pixels, makes an enormous one smaller first, and draws SVG", async () => {
    const { default: sharp } = await import("sharp");
    const { createCanvas, loadImage } = await import("@napi-rs/canvas");
    const board = { pages: [{ id: "p", name: "P" }], nodes: [{ id: "n", type: "image", pageId: "p", x: 0, y: 0, width: 200, height: 200, content: {} }] };
    const middle = async (bytes: Uint8Array) => {
      const drawn = await renderBoardPicture(board, { pageId: "p", pictureBytes: async () => bytes });
      const canvas = createCanvas(drawn.width, drawn.height), paper = canvas.getContext("2d");
      paper.drawImage(await loadImage(Buffer.from(drawn.bytes)), 0, 0);
      return [...paper.getImageData(Math.round(drawn.width / 2), Math.round(drawn.height * 0.75), 1, 1).data.slice(0, 3)];
    };
    const blue = (side: number) => sharp({ create: { width: side, height: side, channels: 3, background: { r: 0, g: 0, b: 255 } } }).png().toBuffer();
    expect(await middle(await blue(40))).toEqual([0, 0, 255]);
    const before = process.memoryUsage().rss;
    expect(await middle(await blue(12_000))).toEqual([0, 0, 255]);
    // Opened whole, it is 576 MB.
    expect(process.memoryUsage().rss - before).toBeLessThan(450_000_000);
    const drawing = (inside: string) => Buffer.from(`<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="40" height="40">${inside}</svg>`);
    expect(await middle(drawing('<rect width="40" height="40" fill="blue"/>'))).toEqual([0, 0, 255]);
    // A drawing that names a file on the server shows nothing of it.
    const { writeFileSync, rmSync } = await import("node:fs");
    writeFileSync("svg-outside.png", await blue(40));
    try {
      for (const address of ["svg-outside.png", `file:///${process.cwd().replaceAll("\\", "/")}/svg-outside.png`])
        expect(await middle(drawing(`<image width="40" height="40" xlink:href="${address}"/>`))).not.toEqual([0, 0, 255]);
    } finally {
      rmSync("svg-outside.png");
    }
  }, 40_000);
});
