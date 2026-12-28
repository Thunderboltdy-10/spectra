import { describe, expect, it } from "vitest";
import { keepOthersWriting } from "./keep-others-writing";

type N = { type: string; attrs?: Record<string, unknown>; content?: N[]; text?: string; marks?: Array<{ type: string }> };
const t = (text: string, ...marks: string[]): N => ({ type: "text", text, ...(marks.length ? { marks: marks.map((type) => ({ type })) } : {}) });
const p = (blockId: string, ...content: Array<N | string>): N => ({ type: "paragraph", attrs: { blockId }, content: content.map((entry) => (typeof entry === "string" ? t(entry) : entry)) });
const doc = (...content: N[]) => ({ tiptap: { type: "doc", content } });
const textOf = (node: N): string => node.text ?? (node.content ?? []).map(textOf).join("");
const page = (read: unknown, edited: unknown, live: unknown) => {
  const next = keepOthersWriting("document", read, edited, live) as { tiptap: N; blocks: Array<{ id: string; text: string }> };
  return { ...next, texts: next.tiptap.content!.map(textOf) };
};

describe("an edit saved after the work moved on", () => {
  const read = doc(p("a", "Wind shapes the land. It is strong."), p("b", "My own note"));

  it("keeps the letters typed in another paragraph meanwhile", () => {
    const edited = doc(p("a", "Wind is strong."), p("new", "A new line."), p("b", "My own note"));
    const next = page(read, edited, doc(p("a", "Wind shapes the land. It is strong."), p("b", "My own note here, wri")));
    expect(next.texts).toEqual(["Wind is strong.", "A new line.", "My own note here, wri"]);
    expect(next.blocks.map((block) => block.text)).toEqual(next.texts);
  });

  it("keeps both people's words in one paragraph", () => {
    const edited = doc(p("a", t("Wind", "bold"), " shapes the land. It is strong."), p("b", "My own note"));
    const next = page(read, edited, doc(p("a", "Wind shapes the land. It is strong. And cold"), p("b", "My own note")));
    expect(next.tiptap.content![0]!.content).toEqual([t("Wind", "bold"), t(" shapes the land. It is strong. And cold")]);
  });

  it("keeps what was typed at the end of a paragraph rewritten whole", () => {
    const edited = doc(p("a", "Gales carve every ridge up here, all year."), p("b", "My own note"));
    const [first] = page(read, edited, doc(p("a", "Wind shapes the land. It is strong. Really"), p("b", "My own note"))).texts;
    expect(first).toContain("Gales carve every ridge up here, all year.");
    expect(first).toContain("Really");
  });

  it("keeps a paragraph someone is writing in although the edit takes it out, and one they added", () => {
    const next = page(read, doc(p("a", "Wind shapes the land. It is strong.")), doc(p("a", "Wind shapes the land. It is strong."), p("b", "My own note goes on"), p("c", "Another")));
    expect(next.texts).toEqual(["Wind shapes the land. It is strong.", "My own note goes on", "Another"]);
  });

  it("leaves out what the edit takes out and nobody touched", () => {
    expect(page(read, doc(p("a", "Wind shapes the land. It is strong.")), doc(p("a", "Wind shapes the land. It is strong!"), p("b", "My own note"))).texts).toEqual(["Wind shapes the land. It is strong!"]);
  });

  it("keeps a point typed into a list that grows by another", () => {
    const list = (...items: string[]): N => ({ type: "bulletList", attrs: { blockId: "l" }, content: items.map((item) => ({ type: "listItem", content: [{ type: "paragraph", content: [t(item)] }] })) });
    const next = page(doc(list("one", "two")), doc(list("one", "two", "three")), doc(list("one and a half", "two")));
    expect(next.tiptap.content![0]!.content!.map(textOf)).toEqual(["one and a half", "two", "three"]);
  });

  it("is the edit as it was when nobody wrote", () => {
    const edited = doc(p("a", "New"));
    expect(keepOthersWriting("document", read, edited, structuredClone(read))).toBe(edited);
  });

  it("keeps a card and a cell changed by someone else in other kinds of work", () => {
    const cards = (one: string, two: string, ...more: string[]) => ({ cards: [["1", one], ["2", two], ...more.map((front, index) => [`${index + 3}`, front])].map(([id, front]) => ({ id, front, back: "x" })) });
    expect(keepOthersWriting("flashcard_deck", cards("a", "b"), cards("A", "b", "c"), cards("a", "b edited"))).toEqual(cards("A", "b edited", "c"));
    const sheet = (cells: Record<string, unknown>) => ({ sheets: [{ id: "s", cells }] });
    expect(keepOthersWriting("sheets", sheet({ A1: 1, B1: 2 }), sheet({ A1: 1, B1: 3 }), sheet({ A1: 9, B1: 2, C1: 4 }))).toEqual(sheet({ A1: 9, B1: 3, C1: 4 }));
  });
});
