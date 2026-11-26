// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import { afterEach, describe, expect, it } from "vitest";
import { documentSchemaExtensions } from "../editor/document-extensions";
import { DocumentTab } from "../editor/document-tab";
import { changeCase } from "../editor/text-case";

let editor: Editor;
function open(content: unknown) {
  editor = new Editor({
    element: document.body.appendChild(document.createElement("div")),
    extensions: [...documentSchemaExtensions(), DocumentTab] as never[],
    content: content as never,
  });
  return editor;
}
function press(key: string, shiftKey = false) {
  const event = new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true });
  editor.view.someProp("handleKeyDown", (handle) => handle(editor.view, event) || undefined);
}
const paragraph = (text: string, marks?: unknown[]) => ({ type: "paragraph", content: [{ type: "text", text, ...(marks ? { marks } : {}) }] });
const bullets = (...texts: string[]) => ({ type: "bulletList", content: texts.map((text) => ({ type: "listItem", content: [paragraph(text)] })) });
const doc = (...content: unknown[]) => ({ type: "doc", content });

afterEach(() => editor?.destroy());

describe("Tab in a document", () => {
  it("goes a level deeper in a list and Shift takes it back", () => {
    open(doc(bullets("One", "Two")));
    editor.commands.setTextSelection(editor.state.doc.content.size - 4);
    press("Tab");
    expect(editor.state.doc.firstChild?.firstChild?.maybeChild(1)?.type.name).toBe("bulletList");
    press("Tab", true);
    expect(editor.state.doc.firstChild?.childCount).toBe(2);
  });

  it("writes a tab inside a line, and Shift+Tab takes it out", () => {
    open(doc(paragraph("Name: Ana")));
    editor.commands.setTextSelection(7);
    press("Tab");
    expect(editor.getText()).toBe("Name: \tAna");
    press("Tab", true);
    expect(editor.getText()).toBe("Name: Ana");
  });

  it("indents at the start of a paragraph, the first line and then all of it", () => {
    open(doc(paragraph("Words")));
    editor.commands.setTextSelection(1);
    press("Tab");
    expect(editor.state.doc.child(0).attrs).toMatchObject({ firstLineIndent: 36, indentLevel: null });
    press("Tab");
    expect(editor.state.doc.child(0).attrs).toMatchObject({ firstLineIndent: 36, indentLevel: 1 });
    press("Tab", true);
    press("Tab", true);
    expect(editor.state.doc.child(0).attrs).toMatchObject({ firstLineIndent: null, indentLevel: null });
  });

  it("indents every selected paragraph", () => {
    open(doc(paragraph("One"), paragraph("Two")));
    editor.commands.selectAll();
    editor.commands.setTextSelection({ from: 1, to: 8 });
    press("Tab");
    expect([0, 1].map((at) => editor.state.doc.child(at).attrs.indentLevel)).toEqual([1, 1]);
  });
});

describe("changing case", () => {
  it("keeps the look of every part and knows words and sentences", () => {
    open(doc({ type: "paragraph", content: [{ type: "text", text: "don't st" }, { type: "text", text: "OP. now", marks: [{ type: "bold" }] }] }));
    editor.commands.setTextSelection({ from: 1, to: editor.state.doc.content.size - 1 });
    changeCase(editor, "title");
    expect(editor.getText()).toBe("Don't Stop. Now");
    changeCase(editor, "sentence");
    expect(editor.getText()).toBe("Don't stop. Now");
    changeCase(editor, "upper");
    expect(editor.state.doc.firstChild?.children.map((part) => [part.text, part.marks.length])).toEqual([["DON'T ST", 0], ["OP. NOW", 1]]);
  });
});
