/* eslint-disable spectra/no-raw-hex-in-styles -- Native PowerPoint fixture colors, not UI styles. */
import { describe, expect, it } from "vitest";
import { align, dragObjects, frameTo, group, groupTaken, inOrder, resizedFrame, restack, turn, ungroup } from "../presentation/arrange";
import { dragLineEnd, LINE_FRAME, LINE_SHAPE, lineArrows, lineEnds, lineLook, setLineArrows, setLineEnds } from "../presentation/lines";
import { holdsWords } from "../presentation/text-look";
import type { PresentationObject, PresentationSlide } from "../presentation/model";

const thing = (id: string, readingOrder: number, more: Partial<PresentationObject> = {}): PresentationObject =>
  ({ id, type: "shape", x: 100, y: 100, width: 100, height: 50, rotation: 0, content: { text: "" }, readingOrder, ...more });
const slideOf = (...objects: PresentationObject[]): PresentationSlide => ({ id: "s", title: "", objects });
const order = (slide: PresentationSlide) => inOrder(slide.objects).map((object) => object.id).join(" ");

describe("layers", () => {
  it("move what is chosen one step, or all the way", () => {
    // Two that share a place (one was deleted, then one added) still move.
    const slide = slideOf(thing("a", 0), thing("b", 1), thing("c", 3), thing("d", 3));
    restack(slide, ["c"], "forward");
    expect(order(slide)).toBe("a b d c");
    restack(slide, ["c"], "forward");
    expect(order(slide)).toBe("a b d c");
    restack(slide, ["a", "b"], "forward");
    expect(order(slide)).toBe("d a b c");
    restack(slide, ["b", "c"], "back");
    expect(order(slide)).toBe("b c d a");
    restack(slide, ["a"], "backward");
    expect(order(slide)).toBe("b c a d");
    expect(slide.accessibility?.readingOrder).toEqual(["b", "c", "a", "d"]);
  });

  it("move a group with what it holds, and a member only inside its group", () => {
    const slide = slideOf(thing("a", 0), thing("b", 1), thing("c", 2), thing("d", 3));
    expect(group(slide, ["a", "c"], "g")).toMatchObject({ x: 100, y: 100, width: 100, height: 50, content: { childIds: ["a", "c"] } });
    // Together where the front one was, as PowerPoint does it.
    expect(order(slide)).toBe("b g a c d");
    restack(slide, ["g"], "front");
    expect(order(slide)).toBe("b d g a c");
    restack(slide, ["a"], "front");
    expect(order(slide)).toBe("b d g c a");
    restack(slide, ["g"], "back");
    expect(order(slide)).toBe("g c a b d");
  });
});

describe("groups", () => {
  it("can hold a group, and let it go again", () => {
    const slide = slideOf(thing("a", 0), thing("b", 1, { x: 300 }), thing("c", 2, { y: 400 }));
    group(slide, ["a", "b"], "inner");
    // A group chosen with its own member is still one thing.
    expect(group(slide, ["inner", "a"], "again")).toBeUndefined();
    expect(group(slide, ["inner", "c"], "outer")).toMatchObject({ x: 100, y: 100, width: 300, height: 350, content: { childIds: ["inner", "c"] } });
    expect(order(slide)).toBe("outer inner a b c");
    // Each press goes one group deeper.
    const [a] = slide.objects;
    expect(groupTaken(slide, a!, undefined, false)?.id).toBe("outer");
    expect(groupTaken(slide, a!, "outer", false)?.id).toBe("outer");
    expect(groupTaken(slide, a!, "outer", true)?.id).toBe("inner");
    expect(groupTaken(slide, a!, "inner", true)).toBeUndefined();
    expect(groupTaken(slide, a!, "b", false)).toBeUndefined();
    expect(ungroup(slide, "inner")).toEqual(["a", "b"]);
    expect(slide.objects.find((object) => object.id === "outer")!.content).toEqual({ childIds: ["a", "b", "c"] });
    expect(ungroup(slide, "outer")).toEqual(["a", "b", "c"]);
    expect(slide.objects.map((object) => object.parentId)).toEqual([undefined, undefined, undefined]);
    expect(order(slide)).toBe("a b c");
  });
});

describe("lining up", () => {
  const at = (slide: PresentationSlide, id: string) => { const { x, y } = slide.objects.find((object) => object.id === id)!; return [x, y]; };

  it("puts a single thing where the slide says, a group with all it holds", () => {
    const slide = slideOf(thing("a", 0), thing("b", 1, { x: 300, y: 200 }));
    group(slide, ["a", "b"], "g");
    align(slide, ["g"], "center", 562.5);
    expect([at(slide, "g"), at(slide, "a"), at(slide, "b")]).toEqual([[350, 100], [350, 100], [550, 200]]);
    align(slide, ["g"], "bottom", 562.5);
    expect([at(slide, "g"), at(slide, "a"), at(slide, "b")]).toEqual([[350, 412.5], [350, 412.5], [550, 512.5]]);
  });

  it("lines several up with each other, leaves a locked one, and spaces three out evenly", () => {
    const slide = slideOf(thing("a", 0), thing("b", 1, { x: 300, y: 200 }), thing("c", 2, { x: 700, y: 300, width: 200 }), thing("held", 3, { x: 0, y: 0, locked: true }));
    align(slide, ["a", "b", "c", "held"], "top", 562.5);
    expect([at(slide, "b"), at(slide, "c"), at(slide, "held")]).toEqual([[300, 100], [700, 100], [0, 0]]);
    align(slide, ["c", "a", "b"], "distribute-x", 562.5);
    expect([at(slide, "a"), at(slide, "b"), at(slide, "c")]).toEqual([[100, 100], [400, 100], [700, 100]]);
  });
});

describe("dragging", () => {
  const place = (slide: PresentationSlide, id: string) => { const { x, y, width, height } = slide.objects.find((object) => object.id === id)!; return [x, y, width, height]; };
  const drag = (start: PresentationSlide, ids: string[], x: number, y: number, snap = false) => {
    const slide = structuredClone(start);
    return { slide, guides: dragObjects(slide, start, ids, { x, y }, 562.5, snap) };
  };

  it("moves a thing without changing its size, however thin or odd it is", () => {
    const start = slideOf(thing("line", 0, { x: 173.2, y: 80.6, width: 583.3, height: 4 }));
    expect(place(drag(start, ["line"], 0.3, 40.2).slide, "line")).toEqual([173.2, 120.6, 583.3, 4]);
    // To the edge and no further, unless it already hung over it.
    expect(place(drag(start, ["line"], 900, 0).slide, "line")).toEqual([416.70000000000005, 80.6, 583.3, 4]);
    const over = slideOf(thing("wide", 0, { x: -50, width: 1_100 }));
    expect(place(drag(over, ["wide"], 0, 30).slide, "wide")).toEqual([-50, 130, 1_100, 50]);
  });

  it("catches what stands still, never its own members", () => {
    const start = slideOf(thing("a", 0), thing("b", 1, { x: 300 }), thing("far", 2, { x: 700, y: 400 }));
    group(start, ["a", "b"], "g");
    const free = drag(start, ["g"], 3, 60, true);
    expect(free.guides).toEqual({});
    expect([place(free.slide, "g"), place(free.slide, "a")]).toEqual([[103, 160, 300, 50], [103, 160, 100, 50]]);
    const caught = drag(start, ["g"], 296, 300, true);
    expect(caught.guides).toEqual({ x: 700, y: 400 });
    expect(place(caught.slide, "g")).toEqual([400, 400, 300, 50]);
  });

  it("keeps a group as large as what it holds", () => {
    const start = slideOf(thing("a", 0), thing("b", 1, { x: 300 }), thing("c", 2, { y: 300 }));
    group(start, ["a", "b"], "inner");
    group(start, ["inner", "c"], "outer");
    const { slide } = drag(start, ["b"], 200, 20);
    expect(place(slide, "inner")).toEqual([100, 100, 500, 70]);
    expect(place(slide, "outer")).toEqual([100, 100, 500, 250]);
    // Resizing a group takes all it holds with it, at every depth.
    const wide = structuredClone(start);
    frameTo(wide, start, "outer", { x: 0, y: 100, width: 600, height: 250 });
    expect([place(wide, "inner"), place(wide, "b"), place(wide, "c")]).toEqual([[0, 100, 600, 50], [400, 100, 200, 50], [0, 300, 200, 50]]);
  });

  it("turns a group by turning what it holds", () => {
    const slide = slideOf(thing("a", 0), thing("b", 1, { x: 300 }));
    group(slide, ["a", "b"], "g");
    turn(slide, "g", 180);
    expect(slide.objects.map((object) => [object.id, Math.round(object.x), Math.round(object.y), object.rotation])).toEqual([["a", 300, 100, 180], ["b", 100, 100, 180], ["g", 100, 100, 0]]);
  });

  it("keeps a picture's shape from its corners, with the other corner still", () => {
    const picture = { x: 100, y: 100, width: 400, height: 200 };
    expect(resizedFrame(picture, "se", { x: 100, y: 0 }, 562.5, true)).toEqual({ x: 100, y: 100, width: 500, height: 250 });
    expect(resizedFrame(picture, "nw", { x: 200, y: 10 }, 562.5, true)).toEqual({ x: 300, y: 200, width: 200, height: 100 });
    expect(resizedFrame(picture, "se", { x: 900, y: 0 }, 562.5, true)).toEqual({ x: 100, y: 100, width: 900, height: 450 });
    expect(resizedFrame(picture, "e", { x: 100, y: 50 }, 562.5, true)).toEqual({ x: 100, y: 100, width: 500, height: 200 });
    // A line stays a line.
    expect(resizedFrame({ x: 100, y: 100, width: 400, height: 4 }, "se", { x: 20, y: 0 }, 562.5, false)).toEqual({ x: 100, y: 100, width: 420, height: 4 });
  });
});

describe("lines", () => {
  const line = (more: Partial<PresentationObject> = {}) => thing("line", 0, { style: { shape: LINE_SHAPE, stroke: "#2B59C3", strokeWidth: 2, line: { straight: "horizontal", arrowEnd: true } }, x: 100, y: 100, width: 200, height: LINE_FRAME, ...more });

  it("run between two ends, whichever way", () => {
    const object = line();
    expect(lineEnds(object)).toEqual({ start: { x: 100, y: 100 }, end: { x: 300, y: 100 } });
    for (const [start, end] of [[{ x: 100, y: 100 }, { x: 300, y: 250 }], [{ x: 300, y: 250 }, { x: 100, y: 100 }], [{ x: 100, y: 250 }, { x: 300, y: 100 }], [{ x: 300, y: 100 }, { x: 100, y: 100 }], [{ x: 50, y: 300 }, { x: 50, y: 100 }]] as const) {
      setLineEnds(object, start, end);
      expect(lineEnds(object)).toEqual({ start, end });
      expect(Math.min(object.width, object.height)).toBeGreaterThanOrEqual(LINE_FRAME);
    }
    expect(object.style!.line).toEqual({ arrowEnd: true, flipV: true, straight: "vertical" });
  });

  it("stay put when a turned one is aimed", () => {
    const object = line({ rotation: 90 });
    const { start, end } = lineEnds(object)!;
    expect([start.x, start.y, end.x, end.y].map(Math.round)).toEqual([200, 0, 200, 200]);
    setLineEnds(object, start, end);
    expect(object).toMatchObject({ rotation: 0, width: LINE_FRAME, height: 200 });
  });

  it("are aimed by an end, which catches a side, stays level, or keeps to a compass direction", () => {
    const object = line(), box = thing("box", 1, { x: 400, y: 300, width: 100, height: 60 });
    const start = structuredClone(slideOf(object, box));
    dragLineEnd(object, start, "end", { x: 98, y: 226 }, 562.5);
    expect(lineEnds(object)!.end).toEqual({ x: 400, y: 330 });
    dragLineEnd(object, start, "end", { x: 98, y: 226 }, 562.5, { snap: false });
    expect(lineEnds(object)!.end).toEqual({ x: 398, y: 326 });
    dragLineEnd(object, start, "end", { x: 50, y: 6 }, 562.5);
    expect(lineEnds(object)).toEqual({ start: { x: 100, y: 100 }, end: { x: 350, y: 100 } });
    dragLineEnd(object, start, "end", { x: 0, y: 190 }, 562.5, { even: true });
    const { end } = lineEnds(object)!;
    expect(Math.round(end.x - 100)).toBe(Math.round(end.y - 100));
    dragLineEnd(object, start, "start", { x: -500, y: 0 }, 562.5);
    expect(lineEnds(object)).toEqual({ start: { x: 0, y: 100 }, end: { x: 300, y: 100 } });
  });

  it("hold no words, and carry their arrows", () => {
    const object = line();
    expect(holdsWords(object)).toBe(false);
    setLineArrows(object, "both");
    expect(lineArrows(lineLook(object)!)).toBe("both");
    setLineArrows(object, "none");
    expect(lineLook(object)).toEqual({ color: "#2B59C3", width: 2, straight: "horizontal" });
  });
});
