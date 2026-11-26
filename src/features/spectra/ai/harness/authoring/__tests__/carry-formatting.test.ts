import { describe, expect, it } from "vitest";
import { carriedMarkdown } from "../carry-formatting";
import { applyDocumentEdits, documentFromMarkdown, documentToMarkdown } from "../document";
import { applyPresentationEdits } from "../presentation";

const edit = (content: unknown, find: string, replace: string) =>
  documentFromMarkdown(applyDocumentEdits(documentToMarkdown(content), [{ op: "replace", find, replace }]), content);
const edited = (markdown: string, find: string, replace: string) => documentToMarkdown(edit(documentFromMarkdown(markdown), find, replace));

describe("an edit keeps the look of the words it changes", () => {
  it("fills a bold blank in bold", () => {
    expect(edited("The **......** makes energy.", "......", "mitochondrion")).toBe("The **mitochondrion** makes energy.");
    expect(edited("The **......** makes energy.", "The **......** makes", "The mitochondrion makes")).toBe("The **mitochondrion** makes energy.");
    expect(edited("The **......** makes energy.", "The ...... makes", "The powerhouse of the cell makes")).toBe("The **powerhouse of the cell** makes energy.");
  });
  it("keeps it in lists and tables", () => {
    expect(edited("- One\n- **____** is two\n- Three", "**____** is two", "Water is two")).toBe("- One\n- **Water** is two\n- Three");
    expect(edited("| A | B |\n| --- | --- |\n| **...** | x |", "**...**", "Iron")).toContain("**Iron**");
  });
  it("lets the assistant take a look off, and put one on", () => {
    expect(edited("A **word** here.", "**word**", "word")).toBe("A word here.");
    expect(edited("A word here.", "word", "*word*")).toBe("A *word* here.");
    expect(edited("A **word** here.", "**word**", "*term*")).toBe("A *term* here.");
  });
  it("keeps bold off words only added beside it", () => {
    expect(edited("**Note:** look here.", "look here", "always look here")).toBe("**Note:** always look here.");
    expect(edited("A **bold** start.", "A **bold** start.", "A **bold** start and more.")).toBe("A **bold** start and more.");
  });
  it("keeps looks Markdown cannot say where they were", () => {
    const content = { tiptap: { type: "doc", content: [{ type: "paragraph", attrs: { blockId: "a" }, content: [
      { type: "text", text: "Answer: " },
      { type: "text", text: "......", marks: [{ type: "bold" }, { type: "textStyle", attrs: { fontFamily: "Georgia" } }] },
    ] }] } };
    const next = edit(content, "Answer: **......**", "Answer: forty two") as unknown as { tiptap: { content: Array<{ content: Array<{ text: string; marks?: Array<{ type: string }> }> }> } };
    const run = next.tiptap.content[0]!.content.at(-1)!;
    expect(run.text).toBe("forty two");
    expect(run.marks?.map((mark) => mark.type).sort()).toEqual(["bold", "textStyle"]);
  });
  it("does the same for text kept as Markdown", () => {
    expect(carriedMarkdown("The **......** pump", "The sodium pump")).toBe("The **sodium** pump");
    expect(carriedMarkdown("- **a** b\n- c", "- **a** b\n- d")).toBe("- **a** b\n- d");
  });
});

describe("an edit to a slide", () => {
  const red = "#ff0000";
  const deck = {
    slides: [{ id: "s", title: "T", layoutId: "title-content", objects: [
      { id: "title", type: "text", x: 1, y: 1, width: 800, height: 80, content: { text: "T" }, style: {} },
      { id: "body", type: "text", x: 40, y: 200, width: 700, height: 300, style: { fontSize: 20 }, content: { text: "The ...... is bold\nSecond", paragraphs: [
        { runs: [{ text: "The " }, { text: "......", bold: true, color: red }, { text: " is bold" }] },
        { runs: [{ text: "Second", italic: true }], bullet: "bullet" },
      ] } },
    ] }],
  };
  const body = (content: unknown) =>
    (content as { slides: Array<{ objects: Array<{ id: string; x: number; content: { paragraphs: Array<{ runs: Array<Record<string, unknown>>; bullet?: string }> } }> }> }).slides[0]!.objects.find((object) => object.id === "body")!;

  it("fills a blank in its own look, even across runs", () => {
    const next = body(applyPresentationEdits(deck, [{ op: "replace", find: "The ...... is", replace: "The cell wall is" }]));
    expect(next.content.paragraphs[0]!.runs).toEqual([{ text: "The " }, { text: "cell wall", bold: true, color: red }, { text: " is bold" }]);
  });
  it("keeps the box and the looks when the body is written again", () => {
    const next = body(applyPresentationEdits(deck, [{ op: "update_slide", slide: 1, body: "The answer is bold\n- Second" }]));
    expect(next.x).toBe(40);
    expect(next.content.paragraphs[0]!.runs).toEqual([{ text: "The " }, { text: "answer", bold: true, color: red }, { text: " is bold" }]);
    expect(next.content.paragraphs[1]).toMatchObject({ bullet: "bullet", runs: [{ text: "Second", italic: true }] });
  });
});
