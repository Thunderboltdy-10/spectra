/* eslint-disable spectra/no-raw-hex-in-styles -- Native PowerPoint fixture colors, not UI styles. */
import { describe, expect, it } from "vitest";
import { apartFromFile, carriedObjects, clipboardOf, copiesFor, fillCells, pastedCells, pickedObjects } from "../presentation/clipboard";
import { placeOnSlide, type PresentationObject, type PresentationSlide, type PresentationTableCell } from "../presentation/model";

const box = (id: string, more: Partial<PresentationObject> = {}): PresentationObject => ({ id, type: "text", x: 100, y: 100, width: 200, height: 60, rotation: 0, content: { text: id }, ...more });
const slide = (objects: PresentationObject[]): PresentationSlide => ({ id: "slide", title: "Slide", objects });
let made = 0;
const newId = () => `new-${(made += 1)}`;

describe("the slide clipboard", () => {
  it("carries the chosen objects whole, and reads as their words elsewhere", () => {
    const table = box("table", { type: "table", content: { rows: [[{ text: "Time" }, { text: "a < b" }], [{ text: "1" }, { text: "2\n3" }]] } });
    const { text, html } = clipboardOf("deck-1", [box("Pablo’s “idea” ñ"), table]);
    expect(text).toBe("Pablo’s “idea” ñ\nTime\ta < b\n1\t2 3");
    expect(html).toContain("<table><tr><td>Time</td><td>a &lt; b</td></tr>");
    // Chrome wraps what it hands over.
    const back = carriedObjects(`<html><body><!--StartFragment-->${html}<!--EndFragment--></body></html>`)!;
    expect(back.from).toBe("deck-1");
    expect(back.objects.map((object) => object.id)).toEqual(["Pablo’s “idea” ñ", "table"]);
    expect(back.objects[1]!.content).toMatchObject(table.content as object);
  });

  it("is not fooled by other HTML", () => {
    expect(carriedObjects("<p>words</p>")).toBeUndefined();
    expect(carriedObjects('<div data-spectra-slide="%7Bbroken">x</div>')).toBeUndefined();
    expect(carriedObjects(`<div data-spectra-slide="${encodeURIComponent('{"from":1,"objects":[]}')}">x</div>`)).toBeUndefined();
  });

  it("takes a group with what it holds, and gives the copy its own members", () => {
    const on = slide([box("group", { type: "group", content: { childIds: ["one", "two"] } }), box("one", { parentId: "group" }), box("two", { parentId: "group" }), box("other")]);
    const picked = pickedObjects(on, ["group"]);
    expect(picked.map((object) => object.id)).toEqual(["group", "one", "two"]);
    const [group, one, two] = copiesFor(on, picked, newId);
    expect(group!.content).toEqual({ childIds: [one!.id, two!.id] });
    expect([one!.parentId, two!.parentId]).toEqual([group!.id, group!.id]);
    expect(new Set([...on.objects, group!, one!, two!].map((object) => object.id)).size).toBe(7);
    // A member copied without its group stands on its own.
    expect(copiesFor(on, [on.objects[1]!], newId)[0]!.parentId).toBeUndefined();
  });

  it("puts a copy where it was on another slide, and a step aside on its own, each further than the last", () => {
    const object = box("one");
    expect(copiesFor(slide([]), [object], newId)[0]).toMatchObject({ x: 100, y: 100 });
    const on = slide([object]);
    on.objects.push(...copiesFor(on, [object], newId));
    on.objects.push(...copiesFor(on, [object], newId));
    expect(on.objects.map(({ x, y }) => [x, y])).toEqual([[100, 100], [120, 120], [140, 140]]);
    expect(on.objects.at(-1)!.readingOrder).toBeGreaterThan(on.objects[1]!.readingOrder!);
  });

  it("keeps copies on the slide", () => {
    const wide = box("wide", { x: 790, y: 500, width: 200, height: 60 });
    const [copy] = copiesFor(slide([wide]), [wide], newId);
    expect([copy!.x + copy!.width, copy!.y + copy!.height]).toEqual([1_000, 562.5]);
  });

  it("keeps the look of what leaves its PowerPoint file, and nothing that points back into it", () => {
    const title = box("title", { content: { text: "Enzymes", paragraphs: [{ runs: [{ text: "Enzymes" }, { text: "!", color: "#ff0000" }] }], nativeShapeId: "4", nativePlaceholder: "title:", nativeLook: { fontSize: 40, fontWeight: 700, color: "#112233", align: "center" }, nativeAppearance: { fill: "#eeeeee", line: "none" } } });
    const apart = apartFromFile(title);
    expect(apart.content).toEqual({ text: "Enzymes", paragraphs: [{ alignment: "center", runs: [{ text: "Enzymes", fontSizePt: 40, bold: true, color: "#112233" }, { text: "!", fontSizePt: 40, bold: true, color: "#ff0000" }] }] });
    expect(apart.style).toEqual({ fill: "#eeeeee" });
    const chart = apartFromFile(box("chart", { type: "chart", content: { chartType: "line", categories: [], series: [], nativeChartPart: "/ppt/charts/chart1.xml", nativeShapeId: "2", nativeColors: ["#123456"] } }));
    expect(chart.content).toEqual({ chartType: "line", categories: [], series: [], nativeColors: ["#123456"] });
  });
});

describe("a table pasted onto a slide", () => {
  it("is told from words", () => {
    expect(pastedCells("Time\tRate\r\n1\t2\r\n")).toEqual([["Time", "Rate"], ["1", "2"]]);
    expect(pastedCells("just words\nand more")).toBeUndefined();
    expect(pastedCells("\tan indented line")).toBeUndefined();
    expect(pastedCells("a\tb\nc")).toBeUndefined();
  });

  it("fills cells from the one being written, growing the table and keeping its look", () => {
    const cell = (text: string): PresentationTableCell => ({ text, paragraphs: text ? [{ alignment: "center", runs: [{ text, bold: true }] }] : [] });
    const rows = [[cell("a"), cell("b")], [cell("c"), cell("")]];
    const table = box("table", { type: "table", height: 80, content: { rows } });
    fillCells(table, structuredClone(rows), [["1", "2"], ["3", "4"]], { row: 1, column: 1 });
    const now = (table.content as { rows: PresentationTableCell[][] }).rows;
    expect(now.map((row) => row.map((one) => one.text))).toEqual([["a", "b", ""], ["c", "1", "2"], ["", "3", "4"]]);
    expect(now[1]![1]!.paragraphs).toEqual([{ alignment: "center", runs: [{ text: "1", bold: true }] }]);
    expect(table.height).toBeGreaterThan(80);
  });
});

describe("something new on a slide", () => {
  const image = (width: number, height: number) => box("new", { type: "image", x: (1_000 - width) / 2, y: (562.5 - height) / 2, width, height, content: { assetId: "a" } });
  const clear = (one: PresentationObject, other: PresentationObject) => one.x + one.width <= other.x || other.x + other.width <= one.x || one.y + one.height <= other.y || other.y + other.height <= one.y;

  it("goes to the nearest room, a little smaller if it has to", () => {
    const title = box("title", { x: 40, y: 30, width: 900, height: 90 }), points = box("points", { x: 40, y: 140, width: 440, height: 380 });
    const on = slide([title, points]);
    placeOnSlide(on, image(480, 320));
    const made = on.objects.at(-1)!;
    expect(made.width / made.height).toBeCloseTo(1.5);
    expect(made.x + made.width).toBeLessThanOrEqual(1_000);
    expect([clear(made, title), clear(made, points)]).toEqual([true, true]);
    const table = box("table", { type: "table", x: 60, y: 180, width: 880, height: 132, content: { rows: [[{ text: "a" }]] } });
    const under = slide([title]);
    placeOnSlide(under, table);
    expect(under.objects.at(-1)).toMatchObject({ width: 880, height: 132 });
    expect(Math.abs(table.y - 180)).toBeLessThanOrEqual(10);
  });

  it("stays in the middle of a full or empty slide", () => {
    for (const objects of [[], [box("all", { x: 0, y: 0, width: 1_000, height: 562.5 })]]) {
      const on = slide(objects);
      placeOnSlide(on, image(400, 300));
      expect(on.objects.at(-1)).toMatchObject({ x: 300, y: 131.25, width: 400, height: 300 });
    }
  });

  it("keeps a picture's shape inside the box that waits for it", () => {
    const on = slide([box("body", { x: 100, y: 100, width: 800, height: 400, content: { text: "", nativePlaceholder: "body:1" } })]);
    placeOnSlide(on, image(200, 400));
    expect(on.objects).toHaveLength(1);
    expect(on.objects[0]).toMatchObject({ x: 400, y: 100, width: 200, height: 400 });
  });
});
