import { describe, expect, it } from "vitest";
import { editClashes, WHOLE_WORK_REGION } from "../../../../shared/edit-clashes.mjs";

const p = (id: string, text: string, marks?: unknown[]) => ({ type: "paragraph", attrs: { blockId: id },
  ...(text ? { content: [{ type: "text", text, ...(marks ? { marks } : {}) }] } : {}) });
const doc = (...content: unknown[]) => ({ title: "Cells", tags: [], content: { tiptap: { type: "doc", content }, blocks: [] } });
const slide = (id: string, ...elements: unknown[]) => ({ id, elements });
const deck = (...slides: unknown[]) => ({ title: "Talk", tags: [], content: { slides } });
const sheet = (cells: Record<string, unknown>) => ({ title: "Data", tags: [], content: { sheets: [{ id: "s1", name: "One", cells }] } });

describe("edit clashes", () => {
  it("puts different words of one paragraph together", () => {
    expect(editClashes({ base: doc(p("a", "The cell has a wall")), ours: doc(p("a", "The plant cell has a wall")),
      theirs: doc(p("a", "The cell has a thick wall")) })).toEqual([]);
  });
  it("asks only about the paragraph where the same word became two things", () => {
    expect(editClashes({ base: doc(p("a", "One cell"), p("b", "Two")), ours: doc(p("a", "One nucleus"), p("b", "Two more")),
      theirs: doc(p("a", "One ribosome"), p("b", "Two")) })).toEqual(["a"]);
  });
  it("keeps two additions in one spot, and takes the same edit made twice as one", () => {
    expect(editClashes({ base: doc(p("a", "End")), ours: doc(p("a", "End here")), theirs: doc(p("a", "End there")) })).toEqual([]);
    expect(editClashes({ base: doc(p("a", "End")), ours: doc(p("a", "Start")), theirs: doc(p("a", "Start")) })).toEqual([]);
  });
  it("never asks about formatting", () => {
    expect(editClashes({ base: doc(p("a", "Cell")), ours: doc(p("a", "Cell", [{ type: "bold" }])),
      theirs: doc(p("a", "Cell", [{ type: "italic" }])) })).toEqual([]);
  });
  it("asks when one side rewrote what the other removed, not when it only moved", () => {
    expect(editClashes({ base: doc(p("a", "Old words")), ours: doc(p("a", "Entirely new sentence")), theirs: doc() })).toEqual(["a"]);
    expect(editClashes({ base: deck(slide("s", { id: "e", x: 1, text: "Hi" })), ours: deck(slide("s", { id: "e", x: 9, text: "Hi" })),
      theirs: deck(slide("s")) })).toEqual([]);
  });
  it("keeps work on different boxes of one slide, and the newer place of one box", () => {
    const box = (id: string, text: string, x = 0) => ({ id, x, text });
    expect(editClashes({ base: deck(slide("s", box("a", "A"), box("b", "B"))), ours: deck(slide("s", box("a", "A!"), box("b", "B"))),
      theirs: deck(slide("s", box("a", "A"), box("b", "B!"))) })).toEqual([]);
    expect(editClashes({ base: deck(slide("s", box("a", "A"))), ours: deck(slide("s", box("a", "A", 5))), theirs: deck(slide("s", box("a", "A", 8))) })).toEqual([]);
  });
  it("compares a workbook cell by cell and works formulas out again", () => {
    const base = sheet({ A1: { value: "1" }, B1: { value: "2" } });
    expect(editClashes({ base, ours: sheet({ A1: { value: "9" }, B1: { value: "2" } }), theirs: sheet({ A1: { value: "1" }, B1: { value: "8" } }) })).toEqual([]);
    expect(editClashes({ base, ours: sheet({ A1: { value: "9" }, B1: { value: "2" } }), theirs: sheet({ A1: { value: "7" }, B1: { value: "2" } }) })).toHaveLength(1);
    expect(editClashes({ base: sheet({ A1: { formula: "=B1", value: "1" } }), ours: sheet({ A1: { formula: "=B1", value: "2" } }),
      theirs: sheet({ A1: { formula: "=B1", value: "3" } }) })).toEqual([]);
  });
  it("without a shared version asks only where the two read differently", () => {
    expect(editClashes({ base: null, ours: doc(p("a", "Same")), theirs: doc(p("a", "Same")) })).toEqual([]);
    expect(editClashes({ base: null, ours: doc(p("a", "Same"), p("b", "Mine")), theirs: doc(p("a", "Same"), p("b", "Other")) })).toEqual(["b"]);
  });
  it("asks when putting them together would lose words", () => {
    expect(editClashes({ base: doc(p("a", "x")), ours: doc(p("a", "x"), p("b", "Kept")), theirs: doc(p("a", "x"), p("c", "Other")),
      merged: doc(p("a", "x"), p("c", "Other")) })).toEqual(["b"]);
    expect(editClashes({ base: null, ours: null, theirs: doc() })).toEqual([WHOLE_WORK_REGION]);
  });
});
