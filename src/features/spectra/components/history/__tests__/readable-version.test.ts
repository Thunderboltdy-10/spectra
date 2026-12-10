import { describe, expect, it } from "vitest";
import { readableParts, textOf, versionPartChanges } from "../readable-version";

const doc = (...paragraphs: string[]) => ({
  title: "Notes",
  content: {
    tiptap: {
      type: "doc",
      content: paragraphs.map((text) => ({ type: "paragraph", attrs: { id: `b-${text}` }, content: [{ type: "text", text, marks: [{ type: "bold" }] }] })),
    },
    blocks: [{ id: "ignored", text: "not read when the tree is there" }],
  },
});

describe("readableParts", () => {
  it("reads a document's blocks as words, never its structure", () => {
    const parts = readableParts("document", doc("First.", "Second."));
    expect(parts.map((part) => part.text)).toEqual(["Notes", "First.", "Second."]);
    expect(JSON.stringify(parts)).not.toContain("attrs");
  });

  it("reads list items one by one", () => {
    const parts = readableParts("document", {
      content: { tiptap: { type: "doc", content: [{ type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "A" }] }] }, { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "B" }] }] }] }] } },
    });
    expect(parts.map((part) => part.text)).toEqual(["A", "B"]);
  });

  it("labels cards and sheet cells", () => {
    expect(readableParts("flashcard_deck", { content: { cards: [{ id: "x", front: "Q", back: "A" }] } })).toEqual([
      { label: "Card 1 front", text: "Q" },
      { label: "Card 1 back", text: "A" },
    ]);
    expect(readableParts("sheets", { content: { sheets: [{ name: "Marks", cells: { B2: { value: 7, format: { bold: true } } } }] } })).toEqual([
      { label: "Marks B2", text: "7" },
    ]);
  });

  it("skips anything that is not read", () => {
    expect(textOf({ id: "abc", color: "white", width: 12, text: "Kept" })).toBe("Kept");
  });

  it("reads stored quiz and card HTML as words", () => {
    expect(readableParts("quiz", { content: { questions: [{ prompt: "<p>Waves &amp; <strong>motion</strong></p>", options: ["<p>Transverse</p>", "<p>Longitudinal</p>"] }] } })).toEqual([
      { label: "Question 1", text: "Waves & motion Transverse Longitudinal" },
    ]);
    expect(readableParts("flashcard_deck", { content: { cards: [{ front: "<p>A <em>wave</em></p>", back: "<p>Energy</p><p>transfer</p>" }] } })).toEqual([
      { label: "Card 1 front", text: "A wave" },
      { label: "Card 1 back", text: "Energy\ntransfer" },
    ]);
  });

  it("keeps literal markup in document text and source code", () => {
    expect(readableParts("document", doc("<p>literal</p>"))[1]?.text).toBe("<p>literal</p>");
    expect(readableParts("code", { content: { files: [{ path: "index.html", source: "<p>literal</p>" }] } })[0]?.text).toBe("<p>literal</p>");
  });
});

describe("versionPartChanges", () => {
  const parts = (...texts: string[]) => texts.map((text) => ({ text }));

  it("folds what stayed and pairs a replacement", () => {
    expect(versionPartChanges(parts("a", "b", "c"), parts("a", "B!", "c"))).toEqual([
      { kind: "same", count: 1, first: "a" },
      { kind: "changed", label: undefined, before: "b", after: "B!" },
      { kind: "same", count: 1, first: "c" },
    ]);
  });

  it("finds an addition in the middle", () => {
    const changes = versionPartChanges(parts("a", "c"), parts("a", "b", "c"));
    expect(changes.map((change) => change.kind)).toEqual(["same", "added", "same"]);
  });

  it("finds a removal", () => {
    const changes = versionPartChanges(parts("a", "b", "c"), parts("a", "c"));
    expect(changes.map((change) => change.kind)).toEqual(["same", "removed", "same"]);
  });

  it("says nothing changed when nothing did", () => {
    expect(versionPartChanges(parts("a", "b"), parts("a", "b"))).toEqual([{ kind: "same", count: 2, first: "a" }]);
  });
});

describe("long versions", () => {
  it("count only the parts edited in a document of 1,601 paragraphs", async () => {
    const { changeCount } = await import("../readable-version");
    const before = Array.from({ length: 1601 }, (_, index) => ({ text: `Paragraph ${index}` }));
    const after = before.map((part, index) => (index === 0 || index === 1600 ? { text: `${part.text} edited` } : part));
    expect(changeCount(versionPartChanges(before, after))).toBe(2);
    const inserted = [...before.slice(0, 800), { text: "New" }, ...before.slice(800, 1600), { text: "Paragraph 1600 edited" }];
    inserted[0] = { text: "Paragraph 0 edited" };
    expect(changeCount(versionPartChanges(before, inserted))).toBe(3);
  });

  it("see an edit to code after line 2,000", () => {
    const source = Array.from({ length: 2500 }, (_, index) => `line ${index}`).join("\n");
    const before = readableParts("code", { content: { files: [{ path: "a.py", source }] } } as never);
    const after = readableParts("code", { content: { files: [{ path: "a.py", source: source.replace("line 2400", "line 2400 changed") }] } } as never);
    expect(versionPartChanges(before, after).filter((change) => change.kind !== "same")).toEqual([
      expect.objectContaining({ kind: "changed", label: "a.py, line 2401" }),
    ]);
  });
});

describe("version days", () => {
  it("name another year's day with its year", async () => {
    const { versionDays } = await import("../version-history");
    const now = new Date(2026, 11, 10, 12).getTime();
    const days = versionDays(
      [
        { createdAt: new Date(2026, 0, 5, 9).getTime() },
        { createdAt: new Date(2025, 0, 5, 9).getTime() },
      ] as never,
      now,
    );
    expect(days).toHaveLength(2);
    expect(days[1]!.label).toContain("2025");
    expect(days[0]!.label).not.toContain("2026");
  });
});
