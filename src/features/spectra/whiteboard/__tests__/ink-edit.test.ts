/* eslint-disable spectra/no-raw-hex-in-styles -- ink colours here are OneNote stroke data, not styling. */
import { describe, expect, it } from "vitest";
import { normalizeWhiteboardContent, type WhiteboardContent } from "../model";
import { inkContent, simplifyPoints } from "../ink";
import { addInkStroke, eraseInkAt, placedStrokes } from "../ink-edit";
import { lassoPick } from "../lasso";

function board(locked = false): WhiteboardContent {
  return normalizeWhiteboardContent({
    viewport: { x: 0, y: 0, zoom: 1, pageId: "p1" },
    pages: [{ id: "p1", name: "Page 1" }],
    layers: [{ id: "l1", pageId: "p1", name: "Layer 1", visible: true, locked }],
    nodes: [],
    edges: [],
  });
}

const line = (x1: number, y1: number, x2: number, y2: number, steps = 8) => ({
  x: Float64Array.from({ length: steps + 1 }, (_, index) => x1 + ((x2 - x1) * index) / steps),
  y: Float64Array.from({ length: steps + 1 }, (_, index) => y1 + ((y2 - y1) * index) / steps),
});

describe("ink edits", () => {
  it("keeps pressure changes and reversals on strokes with straight geometry", () => {
    const points = simplifyPoints({
      x: Float64Array.of(0, 30, 60, 30, 0),
      y: Float64Array.of(0, 0, 0, 0, 0),
      pressure: Float32Array.of(0.2, 0.8, 0.2, 0.8, 0.2),
    });
    expect([...points.x]).toEqual([0, 30, 60, 30, 0]);
    expect(points.pressure?.[1]).toBeCloseTo(0.8);
  });

  it("lassos sparse strokes by distance and only splits unlocked drawings", () => {
    const content = board();
    for (const y of [22, 45]) {
      addInkStroke(content, { pageId: "p1", layerId: "l1", points: line(0, y, 100, y, 1), tool: "pen", color: "#1f1f1f", width: 2 });
    }
    const drawing = content.nodes[0]!;
    const points = [{ x: 5, y: 12 }, { x: 95, y: 12 }, { x: 95, y: 31 }, { x: 5, y: 31 }];
    content.layers[0]!.locked = true;
    expect(lassoPick(content, points, new Set([drawing.id]))).toEqual({ ids: [drawing.id], split: false });
    content.layers[0]!.locked = false;
    const result = lassoPick(content, points, new Set([drawing.id]));
    expect(result.split).toBe(true);
    const picked = content.nodes.find((node) => node.id === result.ids[0])!;
    expect(placedStrokes(picked).map((stroke) => stroke.id)).toEqual([placedStrokes(drawing)[0]!.id]);
    expect(placedStrokes(drawing)).toHaveLength(2);
  });

  it("joins a stroke to a drawing near it and starts a new one far away", () => {
    const content = board();
    const first = addInkStroke(content, { pageId: "p1", layerId: "l1", points: line(100, 100, 200, 100), tool: "pen", color: "#1F1F1F", width: 2.5 });
    const near = addInkStroke(content, { pageId: "p1", layerId: "l1", points: line(100, 120, 200, 120), tool: "pen", color: "#1f1f1f", width: 2.5 });
    const far = addInkStroke(content, { pageId: "p1", layerId: "l1", points: line(900, 900, 1000, 900), tool: "highlighter", color: "#ffe066", width: 16 });
    expect(near).toBe(first);
    expect(far).not.toBe(first);
    const drawing = content.nodes.find((node) => node.id === first)!;
    expect(inkContent(drawing.content).strokes).toHaveLength(2);
    expect(inkContent(drawing.content).strokes[0]!.color).toBe("#1f1f1f");
    // The frame wraps the ink, and the strokes come back where they were drawn.
    const placed = placedStrokes(drawing);
    expect(placed[0]!.points.x[0]).toBeCloseTo(100, 0);
    expect(placed[1]!.points.y[0]).toBeCloseTo(120, 0);
    expect(placed[0]!.width).toBeCloseTo(2.5, 1);
  });

  it("rubs out whole strokes, removes a drawing left empty, and never touches a locked layer", () => {
    const content = board();
    const id = addInkStroke(content, { pageId: "p1", layerId: "l1", points: line(100, 100, 200, 100), tool: "pen", color: "#1f1f1f", width: 2.5 });
    addInkStroke(content, { pageId: "p1", layerId: "l1", points: line(100, 130, 200, 130), tool: "pen", color: "#1f1f1f", width: 2.5 });
    expect(eraseInkAt(content, "p1", 150, 400, 6)).toBe(0);
    expect(eraseInkAt(content, "p1", 150, 101, 6)).toBe(1);
    expect(inkContent(content.nodes.find((node) => node.id === id)!.content).strokes).toHaveLength(1);
    expect(eraseInkAt(content, "p1", 150, 130, 6)).toBe(1);
    expect(content.nodes.find((node) => node.id === id)).toBeUndefined();

    const fixed = board();
    addInkStroke(fixed, { pageId: "p1", layerId: "l1", points: line(100, 100, 200, 100), tool: "pen", color: "#1f1f1f", width: 2.5 });
    fixed.layers[0]!.locked = true;
    expect(eraseInkAt(fixed, "p1", 150, 100, 6)).toBe(0);
  });

  it("cuts only the ink under an area eraser, leaving the two ends as strokes", () => {
    const content = board();
    const id = addInkStroke(content, { pageId: "p1", layerId: "l1", points: line(100, 100, 200, 100), tool: "pen", color: "#2f5fb3", width: 2 });
    expect(eraseInkAt(content, "p1", 150, 100, 8, "area")).toBe(1);
    const pieces = placedStrokes(content.nodes.find((node) => node.id === id)!);
    expect(pieces).toHaveLength(2);
    const [left, right] = [...pieces].sort((a, b) => a.points.x[0]! - b.points.x[0]!);
    expect(left!.points.x[0]).toBeCloseTo(100, 0);
    expect(Math.max(...left!.points.x)).toBeLessThan(142);
    expect(Math.min(...right!.points.x)).toBeGreaterThan(158);
    expect(right!.color).toBe("#2f5fb3");
    // Rubbing the ends away takes the drawing with them.
    expect(eraseInkAt(content, "p1", 110, 100, 40, "area")).toBe(1);
    expect(eraseInkAt(content, "p1", 190, 100, 40, "area")).toBe(1);
    expect(content.nodes.find((node) => node.id === id)).toBeUndefined();
  });
});
