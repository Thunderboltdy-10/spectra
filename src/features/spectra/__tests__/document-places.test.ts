import { getSchema } from "@tiptap/core";
import { EditorState } from "@tiptap/pm/state";
import type { DecorationSet } from "@tiptap/pm/view";
import { describe, expect, it } from "vitest";
import { wordContentsRows } from "../editor/contents-view";
import { documentSchemaExtensions } from "../editor/document-extensions";
import { CONTENTS_ROW, placeInDocument } from "../editor/document-places";
import { crossReferenceAnchor } from "../lenses/word-bookmarks";

const schema = getSchema(documentSchemaExtensions());
const row = (words: string, href = "#_Toc200000000", styleId = "TOC1") => ({
  type: "paragraph", attrs: { styleId }, content: [{ type: "text", text: words, marks: [{ type: "link", attrs: { href } }] }],
});
const heading = (text: string, blockId?: string) => ({ type: "heading", attrs: { level: 1, ...(blockId ? { blockId } : {}) }, content: [{ type: "text", text }] });
const words = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
const docOf = (...content: object[]) => schema.nodeFromJSON({ type: "doc", content });

describe("contents Word laid out itself", () => {
  const doc = docOf(row("1\tResearch question\t1"), row("Results\t12"), words("Mass\t12"), heading("Research question"), heading("Results"));

  it("are drawn as contents, and nothing else with a tab is", () => {
    const plugin = wordContentsRows();
    const state = EditorState.create({ doc, plugins: [plugin] });
    const drawn = (plugin.getState(state) as DecorationSet).find();
    const lines = drawn.filter((mark) => doc.nodeAt(mark.from)?.type.name === "paragraph" && mark.to - mark.from > 1);
    expect(lines).toHaveLength(2);
    // The dots stand where the last tab is: between the heading and its page.
    const dots = drawn.filter((mark) => mark.to - mark.from === 1).map((mark) => [doc.textBetween(mark.from, mark.to), doc.textBetween(mark.to, mark.to + 1)]);
    expect(dots).toEqual([["\t", "1"], ["\t", "1"]]);
  });

  it("lead to the heading with their words, numbered or not", () => {
    const at = (href: string, text: string) => { const pos = placeInDocument(doc, href, text); return pos === null ? null : doc.nodeAt(pos)!.textContent; };
    expect(at("#_Toc1", "Results\t12")).toBe("Results");
    expect(at("#_Toc1", "2. Results\t12")).toBe("Results");
    expect(at("#_Toc1", "Bibliography\t14")).toBeNull();
    expect(at("https://example.test", "Results")).toBeNull();
    expect(CONTENTS_ROW.test("Introduction\tiv")).toBe(true);
    expect(CONTENTS_ROW.test("Mass\t12.5 g")).toBe(false);
  });
});

it("a cross-reference leads to the block it names, whatever its words", () => {
  const doc = docOf(heading("Method", "block-a"), heading("Results", "block-b"));
  expect(doc.nodeAt(placeInDocument(doc, `#${crossReferenceAnchor("block-b")}`, "see above")!)!.textContent).toBe("Results");
});
