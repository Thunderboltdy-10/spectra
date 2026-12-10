import { describe, expect, it } from "vitest";
import { clampZoom, findInPages, fitScale, joinPage, matchPieces, pageAt, stepZoom, zoomLabel } from "../files/viewer-math";

describe("The viewer's zoom", () => {
  it("steps up and down from wherever it is, within its limits", () => {
    expect(stepZoom(1, 1)).toBe(1.1);
    expect(stepZoom(1, -1)).toBe(0.9);
    expect(stepZoom(1.18, 1)).toBe(1.25);
    expect(stepZoom(1.18, -1)).toBe(1.1);
    expect(stepZoom(6, 1)).toBe(6);
    expect(stepZoom(0.25, -1)).toBe(0.25);
    expect(clampZoom(40)).toBe(6);
    expect(zoomLabel(1.254)).toBe("125%");
  });

  it("fits a page or a picture inside the space it has, never blown up past its cap", () => {
    expect(fitScale(1000, 500, { width: 500, height: 500 })).toBe(0.5);
    expect(fitScale(100, 100, { width: 500, height: 800 })).toBe(1);
    expect(fitScale(100, 100, { width: 500, height: 800 }, 3)).toBe(3);
    expect(fitScale(0, 100, { width: 500, height: 800 })).toBe(1);
  });
});

describe("Finding words in a PDF", () => {
  const pages = [
    { items: ["Cell ", "division"], ends: [false, true] },
    { items: ["Mitosis and cell", "growth"], ends: [true, false] },
  ];

  it("finds every place, on every page, whatever the case", () => {
    expect(findInPages(pages, "CELL")).toEqual([
      { page: 0, start: 0, end: 4 },
      { page: 1, start: 12, end: 16 },
    ]);
    expect(findInPages(pages, "  ")).toEqual([]);
  });

  it("reads across the end of a line as a space", () => {
    expect(joinPage(pages[1]!).text).toBe("Mitosis and cell growth");
    expect(findInPages(pages, "cell growth")).toHaveLength(1);
  });

  it("knows which pieces of text a match covers", () => {
    expect(matchPieces(pages[1]!, { start: 12, end: 23 })).toEqual([
      { item: 0, from: 12, to: 16 },
      { item: 1, from: 0, to: 6 },
    ]);
  });

  it("tells which page is being read", () => {
    const tops = [0, 1000, 2000];
    const heights = [990, 990, 990];
    expect(pageAt(tops, heights, 0, 800)).toBe(0);
    expect(pageAt(tops, heights, 800, 800)).toBe(1);
    expect(pageAt(tops, heights, 9000, 800)).toBe(2);
  });
});

describe("finding after letters whose lower case is longer", () => {
  it("highlights the right letters after a Turkish dotted capital", () => {
    const page = { items: ["İstanbul cell walls"] };
    const [hit] = findInPages([page], "cell");
    expect(page.items[0]!.slice(hit!.start, hit!.end)).toBe("cell");
  });

  it("counts past the old 2,000 limit", () => {
    expect(findInPages([{ items: ["a ".repeat(3_000)] }], "a")).toHaveLength(3_000);
  });
});
