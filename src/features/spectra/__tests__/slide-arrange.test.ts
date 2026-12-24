import { describe, expect, it } from "vitest";
import { align, group, inOrder, restack, ungroup } from "../presentation/arrange";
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
