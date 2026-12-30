// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AiSpeculationDecoration,
  aiSpeculationKey,
  type SpeculativeBlockText,
} from "../editor/ai-speculation-decoration";
import type { ArtifactLiveValue } from "../collaboration/artifact-yjs-model";
import { resolveTargetElement } from "../collaboration/interaction-geometry";
import { documentStage, performanceBeats, performancePatches, type AiPerformance } from "../collaboration/performance";
import { documentSchemaExtensions } from "../editor/document-extensions";
import { documentContentToProseMirrorJson } from "../../../../shared/document-projection.mjs";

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

  it("lets words that arrive in two bursts appear in the order they are read", () => {
    const words = Array.from({ length: 12 }, (_, index) => `word${index}`);
    editor.commands.setContent(`<p>${words.join(" ")}</p>`);
    // The clock only moves as told, however busy the machine is.
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      show([{ index: 0, text: words.slice(0, 1).join(" ") }]);
      show([{ index: 0, text: words.slice(0, 8).join(" ") }]);
      vi.advanceTimersByTime(5);
      show([{ index: 0, text: words.join(" ") }]);
    } finally {
      vi.useRealTimers();
    }
    const delays = [...block(0).querySelectorAll<HTMLElement>(".spectra-ink")].map((word) => Number.parseInt(word.style.animationDelay || "0", 10));
    expect(delays).toHaveLength(12);
    // Give or take the moment between the two.
    delays.slice(1).forEach((delay, index) => expect(delay).toBeGreaterThan(delays[index]! - 8));
    expect(delays.at(-1)).toBeGreaterThan(100);
  });

  it("never draws over a paragraph the person is typing in", () => {
    editor.destroy();
    editor = new Editor({
      element: document.body,
      extensions: [...documentSchemaExtensions(), AiSpeculationDecoration],
      content: { type: "doc", content: ["a", "b"].map((blockId) => ({ type: "paragraph", attrs: { blockId }, content: [{ type: "text", text: "Some words here" }] })) },
    });
    editor.view.dispatch(editor.state.tr.insertText("!", 16));
    show([{ blockId: "a", text: "Some" }, { blockId: "b", text: "Some" }]);
    expect(visible(block(0))).toBe("Some words here!");
    expect(visible(block(1))).toBe("Some");
    // Theirs still as they go on, and as someone else's change comes in.
    editor.view.dispatch(editor.state.tr.insertText("?", 17));
    editor.view.dispatch(editor.state.tr.insertText("x", editor.state.doc.content.size - 1).setMeta("addToHistory", false));
    expect(visible(block(0))).toBe("Some words here!?");
  });

  it("draws the block as the writer has it over what the room holds", () => {
    // The room already has the finished line; the writer is half way through typing it.
    show([{ index: 1, text: "Third plain line, ed" }]);
    expect(visible(block(1))).toBe("Third plain line, ed");
    // Words the room does not have are drawn in, with the marks around them.
    show([{ index: 1, text: "Third bold line, edited again." }]);
    expect(visible(block(1))).toBe("Third bold line, edited again.");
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

  it("keeps each list item's words in it when the room already has them corrected", () => {
    const first = [["Old Faithful:", " erupts every 60 to 110 minutes."], ["Strokkur:", " gave its name to the word geyser's cousin, and sits by the first Geysir."], ["Steamboat:", " the tallest active geyser."], ["El Tatio:", " a high field, best at dawn."]];
    const corrected = first.map(([name, words]) => [name, name === "Strokkur:" ? " means churn in Icelandic, beside Geysir, the one all the others are named after." : words]);
    const list = (items: string[][]) => `<ul>${items.map(([name, words]) => `<li><p><strong>${name}</strong>${words}</p></li>`).join("")}</ul>`;
    const run = (items: string[][]) => items.map((item) => item.join("")).join("");
    editor.commands.setContent(list(corrected));
    const [to, later] = [run(first), run(corrected)];
    for (let length = 4; length <= to.length; length += 3) {
      show([{ index: 0, text: to.slice(0, length), paced: true, over: ["", to, later] }]);
      const items = [...block(0).querySelectorAll("li")];
      let left = length;
      items.forEach((item, index) => {
        const words = first[index]!.join("");
        // A line only begun may still be seen at the end of the one before it.
        const own = words.slice(0, Math.max(0, left));
        left -= words.length;
        const said = visible(item);
        expect(said.startsWith(own) || own.startsWith(said), `${length}: ${said}`).toBe(true);
        expect(Math.abs(said.length - own.length)).toBeLessThan(3);
      });
    }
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

describe("things drawn into a paragraph, while the AI writes it", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  const plain = { id: "p0", type: "paragraph", text: "The mean times." };
  const field = (instruction: string, text: string) => ({ kind: "field", fieldId: "f1", instruction, text, xml: "<w:fieldRuns/>" });
  const contents = { id: "toc", type: "paragraph", text: "Method\nResults", inlineContent: [field('TOC \\o "1-3" \\h', "Method\nResults")] };
  const caption = { id: "cap", type: "paragraph", text: "Table 1: Variables and how they are controlled.",
    inlineContent: [{ kind: "text", text: "Table " }, field("SEQ Table \\* ARABIC", "1"), { kind: "text", text: ": Variables and how they are controlled." }] };
  const sum = { id: "sum", type: "paragraph", text: "So m = 4 grams in all.", inlineContent: [{ kind: "text", text: "So " }, { kind: "equation", latex: "m = 4" }, { kind: "text", text: " grams in all." }] };

  /** What a reader sees of one block at each step of the edit that adds it. */
  const watched = (added: Record<string, unknown> & { id: string }) => {
    const value = (blocks: unknown[]): ArtifactLiveValue => ({ title: "IA", tags: [], content: { blocks } });
    const [base, desired] = [value([plain]), value([plain, added])];
    const performance = { artifactId: "a1", typeKey: "document", seed: 3, tempo: 1, regionIds: [], actor: { id: "x", kind: "ai", name: "Ada's AI" }, ...performancePatches(base, desired) } as unknown as AiPerformance;
    const beats = performanceBeats(performance, base);
    const host = document.createElement("div");
    document.body.append(host);
    const editor = new Editor({ element: host, extensions: [...documentSchemaExtensions(), AiSpeculationDecoration], content: documentContentToProseMirrorJson(desired.content) });
    const seen = beats.map((_, index) => {
      const block = documentStage(performance, beats, index, base)?.blocks.find((entry) => entry.id === added.id);
      if (!block) return "?";
      if (block.state !== "writing") return block.state;
      editor.view.dispatch(editor.state.tr.setMeta(aiSpeculationKey, [{ blockId: block.id, text: block.text, paced: true, over: [block.from, block.to] }]));
      const element = host.querySelector(`[data-block-id="${added.id}"]`)!;
      expect(element.querySelector(".spectra-ai-written")).toBeNull();
      const hidden = element.querySelectorAll(":scope > [data-spectra-unwritten]:not(:has([data-spectra-unwritten]))");
      return `${visible(element)}${[...hidden].some((node) => node.hasAttribute("data-word-field") || node.hasAttribute("data-latex")) ? " (drawn part still to come)" : ""}`;
    });
    editor.destroy();
    return [...new Set(seen)];
  };

  it("has a contents page appear whole, with no words of its own beside it", () => {
    const seen = watched(contents);
    expect(seen.length).toBeLessThanOrEqual(2);
    expect(seen.at(-1)!.split("Method").length).toBeLessThanOrEqual(2);
  });

  it("types the words around a caption's number and an equation, in order", () => {
    for (const [block, first, whole] of [[caption, "Table ", caption.text], [sum, "So ", " grams in all."]] as const) {
      const seen = watched(block);
      expect(seen.length).toBeGreaterThan(3);
      expect(seen.some((text) => text.startsWith(first) && text.length < whole.length)).toBe(true);
      expect(seen.at(-1)).toContain(whole.slice(-14));
      expect(seen.at(-1)).not.toContain("still to come");
    }
  });
});
