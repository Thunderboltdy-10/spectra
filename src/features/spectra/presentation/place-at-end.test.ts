import { describe, expect, it } from "vitest";
import { slideEmbedObject } from "./embed-object";
import { normalizePresentationContent, placeAtEnd, placeOnSlide, type PresentationObject } from "./model";

const embed = (id: string, size = { width: 480, height: 300 }) => slideEmbedObject({ embedId: id, containerRegionId: id, sourceArtifactId: "sheet" }, "Rain", { x: 260, y: 131, ...size }, 0);
const deck = (objects: PresentationObject[]) => normalizePresentationContent({ slides: [{ id: "one", title: "One", objects: [] }, { id: "two", title: "Two", objects }] });
const apart = (a: PresentationObject, b: PresentationObject) => a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;

describe("something sent to a deck from another artifact", () => {
  it("stands on the last slide where there is room", () => {
    const book = deck([embed("small", { width: 300, height: 150 })]);
    expect(placeAtEnd(book, embed("new"), "Rain")).toBe("two");
    const [first, second] = book.slides[1]!.objects;
    expect(apart(first!, second!)).toBe(true);
  });

  it("gets a slide of its own after a full one, at its own size", () => {
    const book = deck([embed("big", { width: 940, height: 520 })].map((object) => ({ ...object, x: 30, y: 20 })));
    const on = placeAtEnd(book, embed("new"), "Rain");
    expect(book.slides).toHaveLength(3);
    expect(book.slides[2]).toMatchObject({ id: on, title: "Rain", objects: [{ id: "new", width: 480, height: 300 }] });
    expect(book.slides[1]!.objects).toHaveLength(1);
  });

  it("never hides another one exactly when put on a full slide", () => {
    const slide = deck([embed("title", { width: 900, height: 100 }), embed("first")]).slides[1]!;
    Object.assign(slide.objects[0]!, { x: 50, y: 10 });
    placeOnSlide(slide, embed("second"));
    const [, first, second] = slide.objects;
    expect(Math.abs(first!.x - second!.x) + Math.abs(first!.y - second!.y)).toBeGreaterThan(20);
  });
});
