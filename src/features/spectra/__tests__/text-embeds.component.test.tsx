// @vitest-environment jsdom

import { cleanup, renderHook } from "@testing-library/react";
import { Editor } from "@tiptap/core";
import { StarterKit } from "@tiptap/starter-kit";
import { afterEach, describe, expect, it, vi } from "vitest";

const convex = vi.hoisted(() => ({ calls: [] as Array<[string, unknown]> }));
vi.mock("convex/react", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  useMutation: (reference: { name: string }) => async (args: unknown) => void convex.calls.push([reference.name, args]),
}));
vi.mock("../../../../convex/_generated/api", () => ({ api: { artifactEmbeds: { removeMany: { name: "removeMany" }, restore: { name: "restore" } } } }));
vi.mock("../components/use-add-reference", () => ({ HOLDS_EMBEDS: new Set(["document", "whiteboard", "presentation"]), embeddable: () => true, useAddReference: () => async () => "" }));

import { useEmbedHostOf, useTextEmbedRecords, withEmbedHint } from "../components/embed-host";
import { atWordStart, focusAgain } from "../components/use-embeds-into-page";
import { withFound } from "../components/use-findable-artifacts";
import type { SpectraArtifact } from "../data/api";
import type { IndexRow } from "../library-index/index-query";
import { textEmbedIds, withoutTextEmbed } from "../../../../shared/text-embeds";
import { parseSpectraRichContent } from "../rich-content/markdown";
import { richContentToMarkdown, richContentToPlainText } from "../rich-content/serialize";
import type { SemanticResult } from "../semantic/types";

const inHtml = (id: string) => `<div data-spectra-reference="" data-reference-id="${id}" data-artifact-id="work"></div>`;

afterEach(() => { cleanup(); convex.calls.length = 0; document.body.innerHTML = ""; });

describe("embeds written in an artifact's words", () => {
  const quiz = { questions: [{ prompt: `<p>What is it?</p>${inHtml("a")}`, explanation: "See\n\n[[embed:b|work]]" }, { prompt: `${inHtml("a")}<p>Again</p>` }] };

  it("finds each once, in HTML and in Markdown", () => {
    expect(textEmbedIds(quiz)).toEqual(["a", "b"]);
    expect(textEmbedIds({ title: "None" })).toEqual([]);
  });

  it("takes one out and leaves the rest as it was", () => {
    expect(withoutTextEmbed(quiz, "a")).toEqual({ questions: [{ prompt: "<p>What is it?</p>", explanation: "See\n\n[[embed:b|work]]" }, { prompt: "<p>Again</p>" }] });
    expect(textEmbedIds(withoutTextEmbed(quiz, "b"))).toEqual(["a"]);
    expect(withoutTextEmbed(quiz, "nowhere")).toBe(quiz);
  });

  it("stays a line of its own through Markdown, and only where the words keep it", () => {
    const read = parseSpectraRichContent("Read this\n\n[[embed:b|work]]\n\nthen write");
    expect(richContentToMarkdown(read, { embeds: true }).trim()).toBe("Read this\n\n[[embed:b|work]]\n\nthen write");
    expect(richContentToMarkdown(read)).not.toContain("[[embed:");
    expect(richContentToPlainText(read)).not.toContain("[[embed:");
  });
});

describe("the records behind them", () => {
  it("lets go of one that left the words, and takes it up again when an undo brings it back", () => {
    const onChange = vi.fn();
    const first = { prompt: inHtml("a") + inHtml("b") };
    const without = { prompt: inHtml("b") };
    const hook = renderHook(({ content }) => useTextEmbedRecords({ artifactId: "quiz", type: "quiz", readOnly: false, content, onChange }), { initialProps: { content: first } });
    hook.result.current.change(without);
    expect(onChange).toHaveBeenCalledWith(without);
    expect(convex.calls).toEqual([["removeMany", { embedIds: ["a"], containerId: "quiz" }]]);
    hook.rerender({ content: without });
    hook.rerender({ content: first });
    expect(convex.calls.slice(1)).toEqual([["restore", { embedId: "a" }]]);
  });

  it("lets go of one an undo takes out, though nothing was typed", () => {
    const first = { prompt: inHtml("a") };
    const hook = renderHook(() => useTextEmbedRecords({ artifactId: "quiz", type: "quiz", readOnly: false, content: first, onChange: vi.fn() }));
    hook.result.current.leaving({ prompt: "" });
    expect(convex.calls).toEqual([["removeMany", { embedIds: ["a"], containerId: "quiz" }]]);
  });

  it("leaves the other kinds of artifact to their own editors", () => {
    const onChange = vi.fn();
    const hook = renderHook(() => useTextEmbedRecords({ artifactId: "doc", type: "document", readOnly: false, content: {}, onChange }));
    expect(hook.result.current.change).toBe(onChange);
  });
});

describe("an empty field's words", () => {
  const host = (type: string, changeable = true) => renderHook(() => useEmbedHostOf("one", type, changeable)).result.current;

  it("say that @ works where it does", () => {
    expect(withEmbedHint("Ask your question", host("quiz"))).toBe("Ask your question, @ for an artifact");
    expect(withEmbedHint("Add a description.", host("planner_task"))).toBe("Add a description. @ for an artifact");
    expect(withEmbedHint("Text", host("presentation"))).toBe("Text, @ for an artifact");
  });

  it("say nothing of it elsewhere", () => {
    expect(withEmbedHint("Text", host("spreadsheet"))).toBe("Text");
    expect(withEmbedHint("Text", host("quiz", false))).toBe("Text");
    expect(withEmbedHint("Text", null)).toBe("Text");
    expect(withEmbedHint("", host("quiz"))).toBe("");
  });
});

describe("typing @", () => {
  it("begins only where a word can", () => {
    document.body.innerHTML = "<p>mail me</p><pre>x </pre>";
    const at = (node: Node, offset: number) => ({ anchorNode: node, anchorOffset: offset }) as unknown as Selection;
    const words = document.querySelector("p")!.firstChild!;
    expect(atWordStart(at(words, 0))).toBe(true);
    expect(atWordStart(at(words, 5))).toBe(true);
    expect(atWordStart(at(words, 4))).toBe(false);
    expect(atWordStart(at(document.querySelector("pre")!.firstChild!, 2))).toBe(false);
  });

  it("goes back to the caret when nothing was chosen, not to the start of the words", () => {
    const element = document.body.appendChild(document.createElement("div"));
    const editor = new Editor({ element, extensions: [StarterKit], content: "<p>What does this show?</p>" });
    editor.commands.setTextSelection(6);
    focusAgain(editor.view.dom as HTMLElement);
    expect(editor.state.selection.from).toBe(6);
    expect(document.activeElement).toBe(editor.view.dom);
    editor.destroy();
  });
});

describe("what a search can offer", () => {
  const near = { _id: "near", title: "Near", blueprintKey: "document" } as SpectraArtifact;
  const row = (sourceId: string, extra: Partial<IndexRow> = {}) =>
    ({ nodeId: `node-${sourceId}`, kind: "work", name: `Row ${sourceId}`, sourceId, typeKey: "document", activityAt: 3, source: { blueprintKey: "document", available: true, owned: true, shared: false, updatedAt: 3 }, ...extra }) as IndexRow;

  it("adds what the page did not have at hand, each once", () => {
    const result = { kind: "artifact", itemId: "said", title: "Said inside", subtype: "quiz", anchor: { kind: "artifact", artifactId: "said" }, ownership: "shared" } as SemanticResult;
    const again = { ...result, itemId: "old", anchor: { kind: "artifact", artifactId: "old" } } as SemanticResult;
    const found = withFound([near], [row("near"), row("old")], [again, result]);
    expect(found.map((one) => [one._id, one.title, one.blueprintKey, one.accessLevel])).toEqual([
      ["near", "Near", "document", undefined],
      ["old", "Row old", "document", "modify"],
      ["said", "Said inside", "quiz", "read"],
    ]);
  });

  it("leaves out what is in the Trash or can no longer be opened", () => {
    const gone = row("gone", { source: { blueprintKey: "document", available: false, owned: false, shared: true, updatedAt: 1 } });
    expect(withFound([], [row("binned", { trashedAt: 5 }), gone], [])).toEqual([]);
  });
});
