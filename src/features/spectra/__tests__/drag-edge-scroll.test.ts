// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { EDGE_BAND, SILENCE_MS, edgeScrollStep, followDragEdges } from "../editor/drag-edge-scroll";

describe("drag edge scrolling", () => {
  it("scrolls only in the bands, faster nearer the edge", () => {
    expect(edgeScrollStep(500, 100, 1000)).toBe(0);
    expect(edgeScrollStep(100 + EDGE_BAND - 10, 100, 1000)).toBeLessThan(0);
    expect(edgeScrollStep(105, 100, 1000)).toBeLessThan(edgeScrollStep(150, 100, 1000));
    expect(edgeScrollStep(995, 100, 1000)).toBeGreaterThan(edgeScrollStep(940, 100, 1000));
    expect(edgeScrollStep(1200, 100, 1000)).toBe(0);
    expect(edgeScrollStep(150, 100, 200)).toBe(0); // too short a page to have bands
  });

  it("stops when drag events fall silent, on drop, and at the end of the page", () => {
    const page = document.createElement("div");
    page.style.overflowY = "auto";
    Object.defineProperties(page, { scrollHeight: { value: 5000 }, clientHeight: { value: 900 } });
    page.getBoundingClientRect = () => ({ top: 0, bottom: 900, left: 0, right: 800, width: 800, height: 900, x: 0, y: 0, toJSON: () => ({}) });
    let top = 0;
    Object.defineProperty(page, "scrollTop", { get: () => top, set: (value: number) => { top = Math.max(0, Math.min(4100, value)); } });
    const editor = document.createElement("div");
    page.append(editor);
    document.body.append(page);
    let time = 0;
    const frames: Array<() => void> = [];
    const stop = followDragEdges(editor, { now: () => time, frame: (run) => frames.push(run), cancel: () => frames.splice(0) });
    const over = (y: number) => document.dispatchEvent(Object.assign(new Event("dragover", { bubbles: true }), { clientX: 400, clientY: y }));
    const run = (count: number) => { for (let i = 0; i < count && frames.length; i++) frames.shift()!(); };

    over(890);
    run(10);
    expect(top).toBeGreaterThan(0);
    const moved = top;
    time += SILENCE_MS + 1;
    run(10);
    expect(frames.length).toBe(0);
    expect(top).toBe(moved);

    over(890);
    document.dispatchEvent(new Event("drop"));
    run(10);
    expect(frames.length).toBe(0);

    time += 1000;
    top = 4100;
    over(890);
    run(1);
    expect(frames.length).toBe(0); // nowhere left to go
    stop();
    page.remove();
  });
});
