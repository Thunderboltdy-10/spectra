// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it } from "vitest";
import { applyHeldFormat, FormatPainter, heldFormat } from "../editor/format-painter";

let editor: Editor | null = null;
const open = (content: string) => {
  editor = new Editor({ extensions: [StarterKit, FormatPainter], content });
  return editor;
};
afterEach(() => {
  editor?.destroy();
  editor = null;
});
const textAt = (target: Editor, text: string) => {
  let found = -1;
  target.state.doc.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text?.includes(text)) found = pos + node.text.indexOf(text);
  });
  return found;
};

describe("format painter", () => {
  it("gives the words it is dragged over the picked up look, and nothing else", () => {
    const e = open("<p>plain words here</p><p><strong>bold</strong> tail</p>");
    const bold = textAt(e, "bold");
    e.commands.setTextSelection({ from: bold, to: bold + 4 });
    e.commands.holdFormat();
    const from = textAt(e, "words");
    e.commands.setTextSelection({ from, to: from + 5 });
    expect(applyHeldFormat(e, heldFormat(e.state)!)).toBe(true);
    expect(e.getHTML()).toBe("<p>plain <strong>words</strong> here</p><p><strong>bold</strong> tail</p>");
  });

  it("takes formatting away when the picked up text is plain, and keeps a link", () => {
    const e = open('<p>plain</p><p><strong>loud <a href="https://spectra.ink">link</a></strong></p>');
    const plain = textAt(e, "plain");
    e.commands.setTextSelection({ from: plain, to: plain + 3 });
    e.commands.holdFormat();
    const from = textAt(e, "loud");
    e.commands.setTextSelection({ from, to: from + 9 });
    applyHeldFormat(e, heldFormat(e.state)!);
    expect(e.getHTML()).not.toContain("<strong>");
    expect(e.getHTML()).toContain('href="https://spectra.ink"');
  });

  it("turns a clicked paragraph into the picked up heading", () => {
    const e = open("<h2>Title</h2><p>Body</p>");
    e.commands.setTextSelection(textAt(e, "Title") + 2);
    e.commands.holdFormat(true);
    e.commands.setTextSelection(textAt(e, "Body") + 2);
    applyHeldFormat(e, heldFormat(e.state)!);
    expect(e.getHTML()).toContain("<h2>Title</h2><h2>Body</h2>");
  });

  it("puts the brush down", () => {
    const e = open("<p>one</p>");
    e.commands.setTextSelection(2);
    e.commands.holdFormat();
    expect(heldFormat(e.state)).not.toBeNull();
    e.commands.dropFormat();
    expect(heldFormat(e.state)).toBeNull();
  });
});
