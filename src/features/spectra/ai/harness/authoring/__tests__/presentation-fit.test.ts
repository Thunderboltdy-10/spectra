import { describe, expect, it } from "vitest";
import { estimateTextHeight } from "../../../../presentation/audit";
import { normalizePresentationContent, presentationObjectText } from "../../../../presentation/model";
import { presentationFromSpec, presentationProblems } from "../presentation";
import { sequentialIdFactory } from "../shared";

function slideOf(spec: Parameters<typeof presentationFromSpec>[0]) {
  return presentationFromSpec({ design: "none", ...spec }, sequentialIdFactory()).slides[0]!;
}

describe("how written copy sits on a slide", () => {
  it("sets body words at a body size, not the size of a new text box", () => {
    const slide = slideOf({ slides: [{ title: "Standing waves", layout: "title-content", body: "Nodes stay still." }] });
    const body = slide.objects.find((object) => presentationObjectText(object) === "Nodes stay still.");
    expect(body?.style?.fontSize).toBeLessThanOrEqual(26);
  });

  it("gives a long title a size whose lines stand inside its box", () => {
    const slide = slideOf({ slides: [{ title: "Standing waves: a still pattern made by moving waves", layout: "title-content", body: "One line" }] });
    const title = slide.objects.find((object) => presentationObjectText(object).startsWith("Standing waves"))!;
    expect(estimateTextHeight(title)).toBeLessThanOrEqual(title.height + 1);
  });

  it("keeps a table on the slide and its words readable", () => {
    const rows = Array.from({ length: 9 }, (_, index) => [`Row ${index}`, "A short cell", "Another"]);
    const slide = slideOf({ slides: [{ title: "Harmonics", layout: "title-content", body: "One line", visual: { type: "table", rows } }] });
    const table = slide.objects.find((object) => object.type === "table")!;
    expect(table.y + table.height).toBeLessThanOrEqual(562.5);
    expect(table.style?.fontSize).toBeGreaterThanOrEqual(12);
  });

  it("sets a designed table for the frame Designer gave it", () => {
    const rows = [["", "Step-up", "Step-down"], ["Secondary turns", "More", "Fewer"], ["Secondary voltage", "Higher", "Lower"]];
    const deck = presentationFromSpec(
      { design: "panel", slides: [{ title: "How a transformer works", body: "- One\n- Two\n- Three", visual: { type: "table", rows } }] },
      sequentialIdFactory(),
    );
    const table = deck.slides[0]!.objects.find((object) => object.type === "table")!;
    expect(table.style?.fontSize).toBeGreaterThanOrEqual(18);
  });

  it("wraps whole words when it decides what fits", () => {
    const narrow = slideOf({ slides: [{ title: "Short", layout: "title-content", body: "One" }] }).objects[0]!;
    const words = { ...narrow, width: 320, content: { text: "Standing waves: still pattern, moving energy?" }, style: { fontSize: 48, lineHeight: 1 } };
    // Five lines, each 1.2 letter heights at single spacing, as the slide and PowerPoint draw them.
    expect(estimateTextHeight(words)).toBeCloseTo(5 * 48 * 1.2);
  });

  it("never paints a patch behind the words it lays out", () => {
    const [paper, ink] = ["#FBFAF7", "#18212B"];
    const deck = presentationFromSpec(
      { theme: { background: paper, heading: ink }, slides: [{ title: "How does temperature affect amylase?", body: "Time for iodine to stop turning black" }, { title: "Method", layout: "title-content", body: "Five temperatures" }] },
      sequentialIdFactory(),
    );
    const boxes = (content: typeof deck) => content.slides.flatMap((slide) => slide.objects.filter((object) => object.type === "text"));
    expect(boxes(deck).length).toBeGreaterThan(3);
    expect(boxes(deck).filter((box) => box.style?.fill !== undefined)).toEqual([]);
    // Decks made before kept that note as a fill, with lines counted in letter heights.
    const old = structuredClone(deck);
    for (const box of boxes(old)) box.style = { fontSize: 38, fontWeight: 680, lineHeight: 1.08, color: ink, fill: paper };
    expect(boxes(normalizePresentationContent(old)).every((box) => box.style?.fill === undefined && box.style?.behind === paper && box.style?.lineHeight === 0.9)).toBe(true);
    // A colour chosen for the box since then is a choice, and stays.
    const chosen = normalizePresentationContent(old);
    boxes(chosen)[0]!.style!.fill = "#FFE08A";
    expect(boxes(normalizePresentationContent(chosen))[0]!.style?.fill).toBe("#FFE08A");
  });

  it("gives a deck's own colour to its cards and white words to a title on it", () => {
    const [paper, accent] = ["#F7FAF4", "#33845A"];
    const theme = { background: paper, accent };
    const deck = presentationFromSpec(
      { theme, design: "band", slides: [{ title: "Plants make food", body: "Light, water and air" }, { title: "Glucose fuels growth", layout: "three-ideas", body: ["Respiration", "Growth", "Storage"] }] },
      sequentialIdFactory(),
    );
    const onBand = deck.slides.flatMap((slide) => slide.objects).filter((object) => object.type === "text" && object.style?.behind === accent);
    expect(onBand.length).toBeGreaterThan(0);
    expect(onBand.every((title) => title.style?.color === "#ffffff")).toBe(true);
    const cards = deck.slides[1]!.objects.filter((object) => object.type === "shape" && presentationObjectText(object));
    expect(cards.map((card) => [card.style?.fill, card.style?.stroke])).toEqual(Array(3).fill([paper, accent]));
  });

  it("tells the author a diagram typed in characters doesn't read", () => {
    const deck = presentationFromSpec(
      { design: "none", slides: [{ title: "Modes", layout: "visual-story", visual: { type: "shape", text: "N ●────────∩────────● N" } }] },
      sequentialIdFactory(),
    );
    expect(presentationProblems(deck).join(" ")).toMatch(/typed in characters/);
  });
});

/* F10: a generated slide showed a clipped heading and "Text overflows this
   object", and the model had been sent round again and again to fix it. */
describe("a finished deck never shows an overflowing box (F10)", () => {
  const longHeadings = [
    "Mitosis: one division that makes two identical body cells for growth and repair",
    "Meiosis: two divisions that make four genetically different gametes for reproduction",
    "Comparing mitosis and meiosis: number of divisions, daughter cells and genetic variation",
  ];
  for (const design of ["rule", "panel", "none"] as const) {
    it(`fits every heading and body with the ${design} look`, () => {
      const deck = presentationFromSpec(
        {
          design,
          slides: longHeadings.map((title) => ({
            title,
            body: "- Prophase, metaphase, anaphase and telophase follow in order\n- Chromosomes line up on the equator\n- Sister chromatids separate to opposite poles",
          })),
        },
        sequentialIdFactory(),
      );
      expect(presentationProblems(deck).filter((problem) => problem.includes("overflows"))).toEqual([]);
    });
  }
});
