/* eslint-disable spectra/no-raw-hex-in-styles -- Native PowerPoint fixture colors, not UI styles. */
import { describe, expect, it } from "vitest";
import { normalizePptxProjectionForReadback, pptxTextFromObjects, pptxTitleFromObjects, pptxSemanticContent } from "../lenses/pptx-readback";
import type { PptxProjection } from "../lenses/projection-contracts";
import type { PresentationObject } from "../presentation/model";
import { pptxOperationsBetween } from "../lenses/office-content";

const content = (text: string) => ({ text, paragraphs: [{ runs: [{ text, bold: true }] }] });
const object = (id: string, type: PresentationObject["type"], value: unknown, readingOrder: number): PresentationObject => ({ id, type, x: 10, y: 20, width: 300, height: 80, rotation: 0, content: value, readingOrder });
function fixture(): PptxProjection {
  const objects = [
    object("title", "text", { ...content("Native title"), nativeShapeKind: "placeholder", nativeShapeId: "1" }, 0),
    object("group", "group", { nativeShapeId: "2", childIds: ["body"] }, 1),
    { ...object("body", "text", { ...content("Grouped body"), nativeShapeId: "3" }, 2), parentId: "group" },
    object("table", "table", { nativeShapeId: "4", rows: [[content("Cell A"), content("Cell B")]] }, 3),
  ];
  return {
    slides: [{ id: "slide", index: 0, title: "Native title", text: ["Native title", "Grouped body", "Cell A", "Cell B"], objects, hasTransition: false, hasTiming: false, speakerNotes: "Notes" }],
    nativeBinding: { version: 1, format: "pptx", profile: "strict-native", macroEnabled: false, semanticDigest: "0".repeat(64) },
  };
}
const signature = (projection: PptxProjection) => JSON.stringify(pptxSemanticContent(projection));

describe("PPTX readback checks", () => {
  it("verifies a rich-text mirror while retaining blank paragraphs, spaces and run formatting", () => {
    const base = fixture();
    const requested = structuredClone(base);
    const rich = {
      text: "  Edited paragraph\n\n",
      paragraphs: [
        { runs: [{ text: "  Edited paragraph", bold: true }] },
        { runs: [{ text: "" }] },
        { runs: [{ text: "" }] },
      ],
      nativeShapeId: "3",
    };
    requested.slides[0]!.objects[2]!.content = rich;
    const normalized = normalizePptxProjectionForReadback(requested, base);
    expect(normalized.slides[0]!.objects[2]!.content).toEqual({ ...rich, text: "Edited paragraph" });
    expect(requested.slides[0]!.objects[2]!.content).toEqual(rich);
    expect(signature(normalized)).not.toBe(signature(base));
    const lostParagraph = structuredClone(normalized);
    (lostParagraph.slides[0]!.objects[2]!.content as typeof rich).paragraphs.pop();
    expect(signature(lostParagraph)).not.toBe(signature(normalized));
  });

  it("takes a box's words from its paragraphs, whatever its plain copy says", () => {
    const base = fixture();
    const requested = structuredClone(base);
    requested.slides[0]!.objects[2]!.content = { ...content("Authored paragraph"), text: "A different request", nativeShapeId: "3" };
    const normalized = normalizePptxProjectionForReadback(requested, base);
    expect(normalized.slides[0]!.objects[2]!.content).toMatchObject({ text: "Authored paragraph" });
    expect(normalized.slides[0]!.text).toContain("Authored paragraph");
    expect(normalized.slides[0]!.text).not.toContain("A different request");
  });

  it("keeps first-match duplicate semantics across a batch of added slides", () => {
    const base = fixture();
    base.slides.push({ ...base.slides[0]!, id: "second-identical", index: 1 });
    const after = { ...base, slides: [...base.slides, { ...base.slides[0]!, id: "copy-a", index: 2 }, { ...base.slides[0]!, id: "copy-b", index: 3 }] };
    expect(pptxOperationsBetween(base, after).filter((operation) => operation.kind === "duplicate-slide")).toEqual([
      { kind: "duplicate-slide", slideId: "slide", newSlideId: "copy-a" },
      { kind: "duplicate-slide", slideId: "slide", newSlideId: "copy-b" },
    ]);
  });
  it("derives all table/group paragraphs and keeps the actual primary object graph", () => {
    const base = fixture();
    expect(pptxTextFromObjects(base.slides[0]!.objects)).toEqual(base.slides[0]!.text);
    expect(pptxTitleFromObjects(base.slides[0]!.objects)).toBe("Native title");
    expect(normalizePptxProjectionForReadback(base, base)).toEqual(base);
    const requested = structuredClone(base);
    requested.slides[0]!.objects = requested.slides[0]!.objects.filter((item) => item.id !== "title");
    const normalized = normalizePptxProjectionForReadback(requested, base);
    expect(normalized.slides[0]!.text).toEqual(["Grouped body", "Cell A", "Cell B"]);
    expect(normalized.slides[0]!.title).toBe("Grouped body");
    expect(normalized.slides[0]!.objects.map((item) => item.readingOrder)).toEqual([0, 1, 2]);
    expect(normalized.slides[0]!.objects[2]!.content).toEqual(base.slides[0]!.objects[3]!.content);
    expect(signature(normalized)).not.toBe(signature(base));
  });

  it("works a slide's words and layers out from its objects, never refusing the save", () => {
    const base = fixture();
    const requested = structuredClone(base);
    requested.slides[0]!.text = ["Not in any native object"];
    requested.slides[0]!.objects[0]!.readingOrder = 3;
    const normalized = normalizePptxProjectionForReadback(requested, base);
    expect(normalized.slides[0]!.text).toEqual(base.slides[0]!.text);
    expect(normalized.slides[0]!.objects.map((item) => item.readingOrder)).toEqual(requested.slides[0]!.objects.map((_, index) => index));
  });

  it("keeps a slide name that isn't its title box's words", () => {
    const base = fixture();
    const requested = structuredClone(base);
    requested.slides[0]!.title = "Not in title object";
    expect(normalizePptxProjectionForReadback(requested, base).slides[0]!.title).toBe("Not in title object");
    expect(pptxOperationsBetween(base, requested)).toEqual([{ kind: "name-slide", slideId: "slide", title: "Not in title object" }]);
  });

  it.each(["title", "body", "table", "style", "order"] as const)("still detects a real %s change that the native writer failed to save", (field) => {
    const base = fixture();
    const requested = structuredClone(base);
    const slide = requested.slides[0]!;
    if (field === "title") slide.objects[0]!.content = { ...content("Changed title"), nativeShapeKind: "placeholder", nativeShapeId: "1" };
    if (field === "body") slide.objects[2]!.content = { ...content("Changed body"), nativeShapeId: "3" };
    if (field === "table") slide.objects[3]!.content = { nativeShapeId: "4", rows: [[content("Changed cell"), content("Cell B")]] };
    if (field === "style") slide.objects[0]!.style = { color: "#FF0000" };
    if (field === "order") slide.objects = [slide.objects[3]!, ...slide.objects.slice(0, 3)];
    const desired = normalizePptxProjectionForReadback(requested, base);
    expect(signature(desired)).not.toBe(signature(base));
  });

  it("lets an object go even when the slide holds words the page can't show", () => {
    const base = fixture();
    base.slides[0]!.text.push("Unknown native paragraph");
    const desired = structuredClone(base);
    desired.slides[0]!.objects.pop();
    expect(normalizePptxProjectionForReadback(desired, base).slides[0]!.objects).toHaveLength(base.slides[0]!.objects.length - 1);
    const style = structuredClone(base);
    style.slides[0]!.objects[0]!.style = { fill: "#FF0000" };
    expect(normalizePptxProjectionForReadback(style, base).slides[0]!.text).toEqual(base.slides[0]!.text);
  });
});
