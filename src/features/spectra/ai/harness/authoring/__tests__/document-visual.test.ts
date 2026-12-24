import { describe, expect, it } from "vitest";
import { documentContentToProseMirrorJson, documentBlocksFromJson } from "../../../../../../../shared/document-projection.mjs";
import { applyDocumentEdits, documentForReading, documentFromMarkdown, documentToMarkdown } from "../document";

const SVG = '<svg viewBox="0 0 640 200">\n\n<circle cx="10" cy="10" r="4" fill="none"/></svg>';
const page = (html = SVG) => `# Waves\n\nThe figure shows a slit.\n\n\`\`\`visual Through a slit\n${html}\n\`\`\`\n\nAfter it.`;

type Node = { type: string; attrs?: Record<string, unknown> };
const nodesOf = (content: unknown) => (documentContentToProseMirrorJson(content) as { content: Node[] }).content;

describe("visuals drawn into a document", () => {
  it("keeps the visual in the page and writes it back as it was", () => {
    const content = documentFromMarkdown(page());
    const visual = nodesOf(content).find((node) => node.type === "visual");
    expect(visual?.attrs).toMatchObject({ title: "Through a slit", html: SVG });
    expect(documentToMarkdown(content)).toContain(page().split("\n\n").slice(2, -1).join("\n\n"));
  });

  it("survives the block mirror, and keeps its identity when words round it change", () => {
    const content = documentFromMarkdown(page());
    const before = nodesOf(content).find((node) => node.type === "visual")!;
    const rebuilt = nodesOf({ blocks: documentBlocksFromJson({ type: "doc", content: nodesOf(content) }) });
    expect(rebuilt.find((node) => node.type === "visual")?.attrs).toMatchObject({ title: "Through a slit", html: SVG });
    const edited = documentFromMarkdown(documentToMarkdown(content).replace("After it.", "Then this."), content);
    expect(nodesOf(edited).find((node) => node.type === "visual")?.attrs?.blockId).toBe(before.attrs?.blockId);
  });

  it("names a long visual when the whole page is read, and its marker keeps it", () => {
    const long = `<svg viewBox="0 0 640 200">${"<g></g>".repeat(300)}</svg>`;
    const content = documentFromMarkdown(page(long));
    const read = documentForReading(content);
    expect(read).not.toContain("<g></g>");
    expect(read).toContain("visual Through a slit");
    const kept = documentFromMarkdown(read, content);
    expect(nodesOf(kept).find((node) => node.type === "visual")?.attrs?.html).toBe(long);
  });

  it("refuses what the sandbox can't show, and in a Word file what can't be a picture", () => {
    expect(() => documentFromMarkdown(page('<script src="https://x.test/a.js"></script>'))).toThrow(/Through a slit/);
    const content = documentFromMarkdown("Words.");
    const inWord = (html?: string) => () => documentFromMarkdown(page(html), { ...content, nativeBinding: { format: "docx" } });
    expect(inWord("<div>A panel</div>")).toThrow(/Word file/);
    expect(inWord()).not.toThrow();
  });

  it("replaces a visual through an edit", () => {
    const content = documentFromMarkdown(page());
    const text = applyDocumentEdits(documentToMarkdown(content), [{ op: "replace", find: 'r="4"', replace: 'r="9"' }]);
    expect(nodesOf(documentFromMarkdown(text, content)).find((node) => node.type === "visual")?.attrs?.html).toContain('r="9"');
  });
});
