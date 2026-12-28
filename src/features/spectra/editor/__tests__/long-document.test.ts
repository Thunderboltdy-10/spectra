// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { FormatBar } from "../format-menu";
import { countText, documentCounts } from "../document-counts";
import { FIRST_SCREEN_BLOCKS, firstScreenContent } from "../first-screen";
import { placeIn } from "../keep-place";
import { QuietPlaceholder } from "../quiet-placeholder";

const cleanup: Array<() => void> = [];
afterEach(() => cleanup.splice(0).forEach((run) => run()));

function open(html: string, extensions: never[] = []) {
  const element = document.createElement("div");
  document.body.append(element);
  const editor = new Editor({ element, extensions: [StarterKit, ...extensions], content: html });
  cleanup.push(() => {
    editor.destroy();
    element.remove();
  });
  return editor;
}

const blocks = (count: number) => Array.from({ length: count }, (_, index) => ({ id: `b${index}`, type: "paragraph", text: `Line ${index}` }));

describe("a long document's first screens", () => {
  it("draws a short document whole", () => {
    expect(firstScreenContent({ blocks: blocks(40) })).toBeNull();
    expect(firstScreenContent(null)).toBeNull();
  });

  it("cuts a long one and leaves the saved content as it was", () => {
    const content = { title: "Kept", blocks: blocks(400) };
    const cut = firstScreenContent(content)!;
    expect(cut.blocks).toHaveLength(FIRST_SCREEN_BLOCKS);
    expect(cut.title).toBe("Kept");
    expect(content.blocks).toHaveLength(400);
  });

  it("keeps only the blocks its nodes are drawn from, so the two still agree", () => {
    const tiptap = { type: "doc", content: blocks(400).map(({ id }) => ({ type: "paragraph", attrs: { blockId: id } })) };
    const cut = firstScreenContent({ blocks: blocks(400), tiptap }) as { blocks: Array<{ id: string }>; tiptap: { content: unknown[] } };
    expect(cut.tiptap.content).toHaveLength(FIRST_SCREEN_BLOCKS);
    expect(cut.blocks.at(-1)!.id).toBe(`b${FIRST_SCREEN_BLOCKS - 1}`);
    expect(tiptap.content).toHaveLength(400);
  });
});

describe("the words under a document", () => {
  it("counts block by block what reading the whole text counts", () => {
    const editor = open("<h1>A title here</h1><p>One two<br>three</p><ul><li><p>four</p></li><li><p>five six</p></li></ul><p></p>");
    const whole = () => countText(editor.getText({ blockSeparator: "\n" }));
    expect(documentCounts(editor.state.doc)).toEqual(whole());
    editor.commands.insertContentAt(editor.state.doc.content.size, "<p>seven eight</p>");
    expect(documentCounts(editor.state.doc)).toEqual(whole());
    expect(whole().words).toBe(11);
  });
});

it("shows the empty line's words without following the page", () => {
  const editor = open("<p></p>", [QuietPlaceholder.configure({ placeholder: "Type / for commands" })] as never[]);
  editor.commands.focus();
  expect(editor.view.dom.querySelector("[data-placeholder]")?.getAttribute("data-placeholder")).toBe("Type / for commands");
  expect(editor.state.plugins.filter((plugin) => (plugin as unknown as { key: string }).key.startsWith("placeholder")).every((plugin) => !plugin.spec.view)).toBe(true);
});

it("carries the format bar from the start, and only when it has somewhere to draw", () => {
  const shows = vi.fn(() => false);
  const bar = document.createElement("div");
  const plugins = open("<p>Some words</p>", [FormatBar.configure({ element: () => bar, shows })] as never[]).state.plugins.length;
  expect(open("<p>Some words</p>", [FormatBar.configure({ element: () => null, shows })] as never[]).state.plugins).toHaveLength(plugins - 1);
});

it("finds the block at the top of the view, past the gaps between sheets", () => {
  const prose = document.createElement("div");
  let top = -250;
  for (const kind of ["p", "p", "gap", "p", "p"]) {
    const child = document.createElement("div");
    if (kind === "gap") child.className = "page-flow-gap";
    const from = top;
    child.getBoundingClientRect = () => ({ top: from, bottom: from + 100 }) as DOMRect;
    top += 100;
    prose.append(child);
  }
  expect(placeIn(prose, 60)).toEqual({ block: 2, offset: -10 });
  expect(placeIn(document.createElement("div"), 0)).toBeNull();
});
