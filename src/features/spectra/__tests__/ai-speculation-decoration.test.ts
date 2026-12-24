// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  AiSpeculationDecoration,
  aiSpeculationKey,
  type SpeculativeBlockText,
} from "../editor/ai-speculation-decoration";
import type { ArtifactLiveValue } from "../collaboration/artifact-yjs-model";
import { resolveTargetElement } from "../collaboration/interaction-geometry";
import { documentStage, performanceBeats, performancePatches, type AiPerformance } from "../collaboration/performance";
import { documentSchemaExtensions } from "../editor/document-extensions";

/** The text a reader sees: hidden words left out, drawn-in words included. */
function visible(element: Element): string {
  let text = "";
  const walk = (node: Node) => {
    if (node instanceof HTMLElement && node.hasAttribute("data-spectra-unwritten")) return;
    if (node.nodeType === Node.TEXT_NODE) text += node.textContent ?? "";
    node.childNodes.forEach(walk);
  };
  walk(element);
  return text;
}

describe("a collaborator's words while they are still writing", () => {
  let editor: Editor;

  beforeEach(() => {
    const host = document.createElement("div");
    document.body.append(host);
    editor = new Editor({
      element: host,
      extensions: [StarterKit, AiSpeculationDecoration],
      content: "<p>First line.</p><p><strong>Third plain line, edited again.</strong></p><ul><li><p>One</p></li><li><p>Two</p></li></ul>",
    });
  });

  afterEach(() => {
    editor.destroy();
    document.body.innerHTML = "";
  });

  const show = (targets: SpeculativeBlockText[]) =>
    editor.view.dispatch(editor.state.tr.setMeta(aiSpeculationKey, targets));
  const block = (index: number) => editor.view.dom.children[index]!;

  it("draws the block as the writer has it over what the room holds", () => {
    // The room already has the finished line; the writer is half way through typing it.
    show([{ index: 1, text: "Third plain line, ed" }]);
    expect(visible(block(1))).toBe("Third plain line, ed");
    // Drawn-in words keep the marks around them.
    expect(block(1).querySelector("strong .spectra-ai-written, .spectra-ai-written strong")).not.toBeNull();
    // Old words still on their screen are drawn back in.
    show([{ index: 0, text: "First old line." }]);
    expect(visible(block(0))).toBe("First old line.");
    expect(visible(block(1))).toBe("Third plain line, edited again.");
  });

  it("adds words at the end of a list line to that line, not to the next one", () => {
    show([{ index: 2, text: "One more\nTwo" }]);
    expect([...block(2).children].map(visible)).toEqual(["One more", "Two"]);
  });

  it("never covers words someone else is typing in the same block", () => {
    const over = ["First line.", "First line, rewritten."];
    show([{ index: 0, text: "First line, re", over }]);
    expect(visible(block(0))).toBe("First line, re");
    editor.view.dispatch(editor.state.tr.insertText("My ", 1));
    expect(visible(block(0))).toBe("My First line.");
  });

  it("follows list lines and clears when the writer is done", () => {
    show([{ index: 2, text: "One\nTw" }]);
    expect(visible(block(2))).toBe("OneTw");
    show([]);
    expect(editor.view.dom.querySelectorAll(".spectra-ai-written, [data-spectra-unwritten]")).toHaveLength(0);
    expect(visible(block(2))).toBe("OneTwo");
  });

  it("leaves the document itself untouched", () => {
    show([]);
    const before = editor.getJSON();
    show([{ index: 0, text: "Something else entirely." }]);
    expect(editor.getJSON()).toEqual(before);
  });

  it("keeps a block the writer has not reached off screen, and settles one just set down", () => {
    show([{ index: 0, text: "", arrival: "pending" }, { index: 1, text: "", arrival: "arriving" }]);
    expect(block(0).classList.contains("spectra-ai-pending")).toBe(true);
    expect(block(0).getAttribute("data-spectra-unwritten")).toBe("true");
    expect(block(1).classList.contains("spectra-ai-arriving")).toBe(true);
    show([{ index: 1, text: "", arrival: "placed" }]);
    expect(block(1).classList.contains("spectra-ai-placed")).toBe(true);
    expect(block(1).hasAttribute("data-spectra-unwritten")).toBe(false);
    expect(block(0).classList.contains("spectra-ai-pending")).toBe(false);
  });

  it("draws a block rewritten through and through as the writer has it, not as the room does", () => {
    const rewrite = "Qx Zy Wv Ut Sr Po Nm Lk Jh Gf Ed Cb Az By Cx Dw";
    show([{ index: 1, text: rewrite }]);
    expect(visible(block(1))).toBe(rewrite);
  });
});

describe("a cell of a document's table", () => {
  it("that is empty takes its first words itself", () => {
    const host = document.createElement("div");
    document.body.append(host);
    const cell = (text: string) => ({ type: "tableCell", content: [{ type: "paragraph", ...(text ? { content: [{ type: "text", text }] } : {}) }] });
    const editor = new Editor({
      element: host,
      extensions: [...documentSchemaExtensions(), AiSpeculationDecoration],
      content: { type: "doc", content: [{ type: "table", attrs: { blockId: "t1" }, content: [{ type: "tableRow", content: [cell("20 °C"), cell(""), cell("")] }] }] },
    });
    editor.view.dispatch(editor.state.tr.setMeta(aiSpeculationKey, [{ blockId: "t1", text: "20 °C\n310 s\n" }]));
    expect([...host.querySelectorAll("td")].map((node) => visible(node))).toEqual(["20 °C", "310 s", ""]);
    editor.destroy();
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  const table = (cell: string) => ({ id: "t1", type: "table", text: `Variable | How\npH | ${cell}`, rows: [["Variable", "How"], ["pH", cell]] });
  const value = (cell: string): ArtifactLiveValue => ({ title: "IA", tags: [], content: { blocks: [table(cell)] } });

  it("is written in once, in the cell itself, word by word", () => {
    const [base, desired] = [value("Buffer at pH 7"), value("The same volume of buffer in each tube")];
    const performance = { artifactId: "a1", typeKey: "document", seed: 3, tempo: 1, regionIds: [], actor: { id: "x", kind: "ai", name: "Ada's AI" }, ...performancePatches(base, desired) } as unknown as AiPerformance;
    const beats = performanceBeats(performance, base);
    expect(new Set(beats.map((beat) => beat.focusPath))).toEqual(new Set(["/content/blocks/0/rows/1/1"]));

    const host = document.createElement("div");
    document.body.append(host);
    const editor = new Editor({
      element: host,
      extensions: [...documentSchemaExtensions(), AiSpeculationDecoration],
      content: { type: "doc", content: [{ type: "table", attrs: { blockId: "t1" }, content: [["Variable", "How"], ["pH", "Buffer at pH 7"]].map((row) => ({ type: "tableRow", content: row.map((text) => ({ type: "tableCell", content: [{ type: "paragraph", content: [{ type: "text", text }] }] })) })) }] },
    });
    // The page finds a table by its id, as it finds a paragraph.
    expect(host.querySelector('[data-block-id="t1"]')?.querySelector("table")).toBeTruthy();
    const midway = beats.map((_, index) => documentStage(performance, beats, index, base)?.blocks[0])
      .find((block) => block?.state === "writing" && block.text.endsWith("The same volume "));
    const stage = midway ?? documentStage(performance, beats, beats.length - 1, base)!.blocks[0]!;
    if (stage.state !== "writing") throw new Error("the cell is not being written");
    editor.view.dispatch(editor.state.tr.setMeta(aiSpeculationKey, [{ blockId: "t1", text: stage.text, over: [stage.from!, stage.to!] }]));
    const cells = [...host.querySelectorAll("td")].map((cell) => visible(cell));
    expect(cells.slice(0, 3)).toEqual(["Variable", "How", "pH"]);
    expect(cells[3]).toBe(stage.text.split("\n").at(-1));
    expect(cells[3]).not.toBe("Buffer at pH 7");
    // Words added at the end of one cell stay out of the next, an empty cell takes its own.
    const say = (text: string) => editor.view.dispatch(editor.state.tr.setMeta(aiSpeculationKey, [{ blockId: "t1", text }]));
    const shown = () => [...host.querySelectorAll("td")].map((cell) => visible(cell));
    say("Variable\nHow it is kept\npH\nBuffer at pH 7");
    expect(shown()).toEqual(["Variable", "How it is kept", "pH", "Buffer at pH 7"]);
    // The hand is in the cell it writes, not in the table's first one.
    host.querySelectorAll<HTMLElement>("td, table, .tableWrapper").forEach((node) => {
      node.getBoundingClientRect = () => new DOMRect(0, 0, 100, 20);
    });
    const at = resolveTargetElement(host, { artifactId: "a1", path: "/blocks/id:t1/rows/1/1" } as never);
    expect(at).toMatchObject({ precision: "exact" });
    expect(at!.element).toBe(host.querySelectorAll("td")[3]);
    editor.destroy();
  });
});
